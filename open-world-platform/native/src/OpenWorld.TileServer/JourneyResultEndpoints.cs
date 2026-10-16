using System.IO.Compression;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace OpenWorld.TileServer;

/// <summary>Bounded reads of immutable, disposable routing results. No ledger state is stored here.</summary>
public static partial class JourneyResultEndpoints
{
    [GeneratedRegex("^[a-f0-9]{32}$")]
    private static partial Regex ResultId();
    private const int MaximumJsonBytes = 32 * 1024 * 1024;

    private static async Task<byte[]> ReadBounded(string file, bool gzip, CancellationToken token)
    {
        await using var stream = File.OpenRead(file);
        using var decoded = gzip ? new GZipStream(stream, CompressionMode.Decompress) : null;
        var source = (Stream?)decoded ?? stream;
        using var buffer = new MemoryStream();
        var block = new byte[64 * 1024];
        int read;
        while ((read = await source.ReadAsync(block, token)) != 0)
        {
            if (buffer.Length + read > MaximumJsonBytes) throw new InvalidDataException("Journey result exceeds its bound.");
            buffer.Write(block, 0, read);
        }
        return buffer.ToArray();
    }

    public static void Map(WebApplication app, string stateRoot, string instanceId)
    {
        var root = Path.Combine(Path.GetFullPath(stateRoot), "processing-jobs", "cache", "journeys");
        var gate = new SemaphoreSlim(2);
        app.MapMethods("/_processing/journeys/{id}/{action}", ["OPTIONS"], context => { context.Response.StatusCode = 204; return Task.CompletedTask; });
        app.MapPost("/_processing/journeys/{id}/{action}", async context =>
        {
            context.Response.Headers.CacheControl = "no-store";
            if (!ProcessingAccess.IsGame(context, instanceId)) { context.Response.StatusCode = 403; return; }
            var id = context.Request.RouteValues["id"]?.ToString() ?? "";
            var action = context.Request.RouteValues["action"]?.ToString();
            if (!ResultId().IsMatch(id)) { context.Response.StatusCode = 400; return; }
            var directory = Path.Combine(root, id);
            await gate.WaitAsync(context.RequestAborted);
            try
            {
                if (action == "release")
                {
                    if (Directory.Exists(directory)) Directory.Delete(directory, true);
                    await context.Response.WriteAsync("{}", context.RequestAborted); return;
                }
                if (action != "read") { context.Response.StatusCode = 404; return; }
                using var query = await ProcessingAccess.ReadJson(context, 16 * 1024);
                using var manifest = JsonDocument.Parse(await ReadBounded(Path.Combine(directory, "manifest.json"), false, context.RequestAborted));
                var info = manifest.RootElement;
                if (info.GetProperty("version").GetString() != "manager-journey-results-v1" || info.GetProperty("id").GetString() != id)
                    throw new InvalidDataException("Journey result generation differs.");
                var selected = query.RootElement;
                var chunks = new Dictionary<int, List<string>>();
                JsonElement? coordinate = null;
                if (selected.TryGetProperty("chunk", out var chunk))
                {
                    var index = chunk.GetInt32();
                    if (index < 0 || index >= info.GetProperty("chunks").GetInt32()) throw new InvalidDataException("Invalid journey chunk.");
                    chunks[index] = [];
                }
                else if (selected.TryGetProperty("ids", out var ids))
                {
                    if (ids.ValueKind != JsonValueKind.Array || ids.GetArrayLength() > 16) throw new InvalidDataException("Too many journey IDs.");
                    foreach (var value in ids.EnumerateArray())
                    {
                        var popId = value.GetString() ?? "";
                        if (popId.Length > 256) throw new InvalidDataException("Invalid journey ID.");
                        if (!info.GetProperty("indices").TryGetProperty(popId, out var entry)) continue;
                        var index = entry.GetInt32();
                        if (!chunks.TryGetValue(index, out var rows)) chunks[index] = rows = [];
                        rows.Add(popId);
                    }
                }
                else if (selected.TryGetProperty("coordinates", out var coordinates))
                {
                    var key = coordinates.GetString() ?? "";
                    if (key.Length > 256) throw new InvalidDataException("Invalid journey coordinates.");
                    if (info.GetProperty("coordinates").TryGetProperty(key, out var entry))
                    { coordinate = entry; chunks[entry.GetProperty("index").GetInt32()] = [entry.GetProperty("id").ToString()]; }
                }
                else throw new InvalidDataException("Missing journey selection.");
                var results = new List<string>();
                var responseLength = 2;
                foreach (var (index, ids) in chunks)
                {
                    using var batch = JsonDocument.Parse(await ReadBounded(Path.Combine(directory, index + ".gz"), true, context.RequestAborted));
                    foreach (var row in batch.RootElement.EnumerateArray())
                        if (ids.Count == 0 || ids.Contains(row.GetProperty("id").ToString()))
                        {
                            var text = coordinate is { } match
                                ? row.GetProperty("commutes").GetProperty(match.GetProperty("direction").GetString()!).GetProperty("transitPaths").GetRawText()
                                : row.GetRawText();
                            responseLength += text.Length + 1;
                            if (responseLength > MaximumJsonBytes) throw new InvalidDataException("Journey response exceeds its bound.");
                            results.Add(text);
                        }
                }
                var response = coordinate is not null ? results.FirstOrDefault() ?? "[]" : "[" + string.Join(',', results) + "]";
                if (response.Length > MaximumJsonBytes) throw new InvalidDataException("Journey response exceeds its bound.");
                context.Response.ContentType = "application/json";
                await context.Response.WriteAsync(response, context.RequestAborted);
            }
            catch (Exception ex) when (ex is IOException or JsonException or InvalidDataException or InvalidOperationException or KeyNotFoundException)
            {
                if (!context.Response.HasStarted) context.Response.StatusCode = 410;
                await context.Response.WriteAsync("{\"error\":\"Journey result is unavailable; prepare demand again.\"}", context.RequestAborted);
            }
            finally { gate.Release(); }
        });
    }
}
