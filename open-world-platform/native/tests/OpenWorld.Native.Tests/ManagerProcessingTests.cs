
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using OpenWorld.TileServer;
using Microsoft.AspNetCore.Http;



public static class ManagerProcessingTests
{
    public static async Task Run(byte[] archive, string? serverPath = null)
    {
        var root = Path.Combine(Path.GetTempPath(), "open-world-processing-tests", Guid.NewGuid().ToString("N"));
        var state = Path.Combine(root, "state");
        var tile = Path.Combine(root, "tiles", "TEST_A");
        Directory.CreateDirectory(tile);
        await File.WriteAllBytesAsync(Path.Combine(tile, "tiles.pmtiles"), archive);
        const string demand="""{"points":[{"id":"h","location":[0,0]},{"id":"w","location":[0.1,0]}],"pops":[{"id":"p","size":100,"residenceId":"h","jobId":"w","drivingSeconds":3600,"drivingDistance":25000}]}""";
        using (var file = File.Create(Path.Combine(tile, "demand_data.json.gz")))
        using (var gzip = new System.IO.Compression.GZipStream(file, System.IO.Compression.CompressionLevel.Fastest))
            await gzip.WriteAsync(Encoding.UTF8.GetBytes(demand));
        var settings = new ProcessingSettingsStore(state);
        Check(!settings.Snapshot().DemandEnabled && !settings.Snapshot().SavesEnabled && !settings.Snapshot().StationNamingEnabled, "Default choices must all be off.");
        settings.Set(new(true, true, true));
        await CheckStageStalls(root, settings);
        Check(new ProcessingSettingsStore(state).Snapshot() == new ProcessingSettings(true,true,true), "Choices did not survive restart.");
        settings.Set(new());
        using var reservation = new TcpListener(IPAddress.Loopback, 0);
        reservation.Start(); var port = ((IPEndPoint)reservation.LocalEndpoint).Port; reservation.Stop();
        var start = new ProcessStartInfo(serverPath ?? Path.Combine(AppContext.BaseDirectory, "open-world-tile-server.exe"))
        { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        foreach (var value in new[] { "serve", "--root", Path.Combine(root, "tiles"), "--port", port.ToString(), "--state-root", state, "--log-root", Path.Combine(root,"logs") })
            start.ArgumentList.Add(value);
        using var server = Process.Start(start)!;
        server.OutputDataReceived += (_, _) => { }; server.ErrorDataReceived += (_, _) => { };
        server.BeginOutputReadLine(); server.BeginErrorReadLine();
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}"), Timeout = TimeSpan.FromSeconds(15) };
        try
        {
            string? token = null;
            for (var tries=0; tries<100 && token is null; tries++)
            {
                if(server.HasExited) throw new InvalidOperationException("Test server exited before health check.");
                try { using var health=await client.GetAsync("/_health"); if(health.IsSuccessStatusCode) {
                    token=health.Headers.GetValues("X-PMTiles-Server-Instance").Single();
                    Check(health.Headers.GetValues("X-OpenWorld-Demand-Stalls").Single()==DemandProcessingService.StallDetectionVersion,"Stage stall policy missing.");
                } }
                catch(HttpRequestException) { }
                if(token is null) await Task.Delay(100);
            }
            Check(token is not null,"Server did not start.");
            async Task<HttpResponseMessage> Post(string path,string body,string? origin=null,bool control=false)
            {
                using var request=new HttpRequestMessage(HttpMethod.Post,path);
                if(origin is not null)request.Headers.Add("Origin",origin);
                if(control)request.Headers.Add("X-PMTiles-Control-Token",token);
                request.Content=new StringContent(body,Encoding.UTF8,"application/json");
                return await client.SendAsync(request);
            }
            var flags="""{"demandEnabled":true,"savesEnabled":true,"stationNamingEnabled":true}""";
            using(var rejected=await Post("/_control/processing",flags,"null"))Check(rejected.StatusCode==HttpStatusCode.Forbidden,"Game could change manager choices.");
            using(var enabled=await Post("/_control/processing",flags,control:true))Check(enabled.IsSuccessStatusCode,await enabled.Content.ReadAsStringAsync());
            using(var discovered=JsonDocument.Parse(await client.GetStringAsync("/_processing/settings")))
                Check(discovered.RootElement.GetProperty("demandAvailable").GetBoolean(),"Packaged helper was missing.");
            var requestBody="""{"version":"manager-processing-v1","kind":"native-demand","cacheMode":"assignments","input":{"tileId":"TEST_A","worldId":"test","includeAssignments":true,"networkProfile":{"tileId":"TEST_A","stations":[],"routes":[],"trains":[]},"farePolicy":{"fare":2}}}""";
            using(var rejected=await Post("/_processing/demand/begin",requestBody,"https://example.com"))Check(rejected.StatusCode==HttpStatusCode.Forbidden,"Untrusted origin could run work.");
            string id;
            using(var begun=await Post("/_processing/demand/begin",requestBody))
            { Check(begun.IsSuccessStatusCode,await begun.Content.ReadAsStringAsync()); using var json=JsonDocument.Parse(await begun.Content.ReadAsStringAsync());id=json.RootElement.GetProperty("id").GetString()!; }
            using(var bad=await Post($"/_processing/demand/{id}/chunk/1","{}","null"))Check(bad.StatusCode==HttpStatusCode.BadRequest,"Out-of-order upload was accepted.");
            using(var begun=await Post("/_processing/demand/begin",requestBody,"null"))
            {using var json=JsonDocument.Parse(await begun.Content.ReadAsStringAsync());id=json.RootElement.GetProperty("id").GetString()!;}
            using(var upload=await Post($"/_processing/demand/{id}/chunk/0",demand,"null"))Check(upload.IsSuccessStatusCode,"Upload failed.");
            using(var run=await Post($"/_processing/demand/{id}/run","{}","null"))
            {
                var output=await run.Content.ReadAsStringAsync();
                Check(run.IsSuccessStatusCode && output.Contains("\"type\":\"complete\""),output);
                using var first=JsonDocument.Parse(output.Split('\n')[0]);
                var pid=first.RootElement.GetProperty("pid").GetInt32();
                Check(pid!=server.Id && pid!=Environment.ProcessId,"Routing ran in the server or client heap.");
                Check(output.Contains("\"assignments\":[{"),"Assignments were not streamed.");
            }
            Check(Directory.GetDirectories(Path.Combine(state,"processing-jobs")).All(path=>Path.GetFileName(path)=="cache"),"Completed job files survived.");
            var journeyRequest = requestBody.Replace("\"cacheMode\":\"assignments\"", "\"cacheMode\":\"journeys\"");
            using (var begun = await Post("/_processing/demand/begin", journeyRequest, "null"))
            { using var json = JsonDocument.Parse(await begun.Content.ReadAsStringAsync()); id = json.RootElement.GetProperty("id").GetString()!; }
            using (var upload = await Post($"/_processing/demand/{id}/chunk/0", demand, "null")) Check(upload.IsSuccessStatusCode, "Journey input upload failed.");
            string journeyId;
            using (var run = await Post($"/_processing/demand/{id}/run", "{}", "null"))
            {
                var output = await run.Content.ReadAsStringAsync(); Check(run.IsSuccessStatusCode, output);
                journeyId = Directory.GetDirectories(Path.Combine(state, "processing-jobs", "cache", "journeys")).Select(Path.GetFileName).Single()!;
                Check(output.Contains("manager-journey-results-v1") && output.Contains(journeyId), "Immutable result handle was not returned.");
            }
            using (var detail = await Post($"/_processing/journeys/{journeyId}/read", """{"ids":["p"]}""", "null"))
            {
                var text = await detail.Content.ReadAsStringAsync(); Check(detail.IsSuccessStatusCode, text);
                using var rows = JsonDocument.Parse(text); Check(rows.RootElement.GetArrayLength() == 1 && rows.RootElement[0].GetProperty("id").GetString() == "p", "Detail lookup differs.");
            }
            using (var chunk = await Post($"/_processing/journeys/{journeyId}/read", """{"chunk":0}""", "null"))
                Check(chunk.IsSuccessStatusCode && (await chunk.Content.ReadAsStringAsync()).Contains("homeToWork"), "Native hydration chunk is unavailable.");
            using (var bad = await Post($"/_processing/journeys/{journeyId}/read", """{"chunk":-1}""", "null")) Check(!bad.IsSuccessStatusCode, "Negative chunk was accepted.");
            using (var bad = await Post($"/_processing/journeys/{journeyId}/read", "{}", "https://example.com")) Check(bad.StatusCode == HttpStatusCode.Forbidden, "Untrusted journey read accepted.");
            using (var released = await Post($"/_processing/journeys/{journeyId}/release", "{}", "null")) Check(released.IsSuccessStatusCode, "Journey release failed.");
            using (var missing = await Post($"/_processing/journeys/{journeyId}/read", """{"ids":["p"]}""", "null")) Check(missing.StatusCode == HttpStatusCode.Gone, "Retired generation was still readable.");
            var largeContext = requestBody.Replace("\"input\":{", "\"input\":{\"padding\":\"" + new string('x', 9 * 1024 * 1024) + "\",");
            using (var oversized = await Post("/_processing/demand/begin", largeContext, "null"))
                Check(oversized.StatusCode == HttpStatusCode.BadRequest && (await oversized.Content.ReadAsStringAsync()).Contains("Processing request is too large"), "The metadata limit was not enforced.");
            using var contextDocument = JsonDocument.Parse(largeContext);
            var contextBytes = contextDocument.RootElement.GetProperty("input").GetRawText();
            foreach (var packaged in new[] { false, true })
            {
                var streamed = """{"version":"manager-processing-v1","kind":"native-demand","cacheMode":"assignments","contextFile":true,"contextVersion":"native-demand-input-stream-v1","input":{"tileId":"TEST_A"}"""
                    + (packaged ? ",\"packagedTileId\":\"TEST_A\",\"gzip\":true}" : "}");
                using (var begun = await Post("/_processing/demand/begin", streamed, "null"))
                { Check(begun.IsSuccessStatusCode, await begun.Content.ReadAsStringAsync()); using var json = JsonDocument.Parse(await begun.Content.ReadAsStringAsync()); id = json.RootElement.GetProperty("id").GetString()!; }
                for (int offset = 0, sequence = 0; offset < contextBytes.Length; offset += 512 * 1024, sequence++)
                    using (var upload = await Post($"/_processing/demand/{id}/context/chunk/{sequence}", contextBytes.Substring(offset, Math.Min(512 * 1024, contextBytes.Length - offset)), "null"))
                        Check(upload.IsSuccessStatusCode, await upload.Content.ReadAsStringAsync());
                if (!packaged) using (var upload = await Post($"/_processing/demand/{id}/chunk/0", demand, "null")) Check(upload.IsSuccessStatusCode, "Demand upload failed.");
                using (var run = await Post($"/_processing/demand/{id}/run", "{}", "null"))
                {
                    var output = await run.Content.ReadAsStringAsync();
                    Check(run.IsSuccessStatusCode && output.Contains("\"type\":\"complete\"") && output.Contains("\"assignments\":[{"), output);
                }
            }
            using(var begun=await Post("/_processing/demand/begin",requestBody,"null"))
            {using var json=JsonDocument.Parse(await begun.Content.ReadAsStringAsync());id=json.RootElement.GetProperty("id").GetString()!;}
            using(var aborted=await Post($"/_processing/demand/{id}/abort","{}","null"))Check(aborted.IsSuccessStatusCode,"Cancellation failed.");
            Check(!Directory.Exists(Path.Combine(state,"processing-jobs",id)),"Cancelled upload survived.");
            using(var disabled=await Post("/_control/processing","""{"demandEnabled":false,"savesEnabled":false,"stationNamingEnabled":false}""",control:true))Check(disabled.IsSuccessStatusCode,"Could not switch processing off.");
            using(var rejected=await Post("/_processing/demand/begin",requestBody,"null"))Check(rejected.StatusCode==HttpStatusCode.BadRequest,"Disabled service accepted a job.");
        }
        finally
        {
            if(!server.HasExited){server.Kill(entireProcessTree:true);await server.WaitForExitAsync();}
            if (!Path.GetFullPath(root).StartsWith(Path.Combine(Path.GetTempPath(),"open-world-processing-tests")+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new InvalidOperationException("Unsafe test cleanup.");
            Directory.Delete(root,true);
        }
    }
    private static void Check(bool condition,string message){if(!condition)throw new InvalidOperationException(message);}

    private static async Task CheckStageStalls(string root, ProcessingSettingsStore settings)
    {
        var helperRoot = Path.Combine(root, "fake-helper");
        Directory.CreateDirectory(helperRoot);
        var nodeName = OperatingSystem.IsWindows() ? "node.exe" : "node";
        File.Copy(Path.Combine(AppContext.BaseDirectory, "processing", nodeName), Path.Combine(helperRoot, nodeName));
        var helper = Path.Combine(helperRoot, "manager-processing.cjs");
        using var metadata = JsonDocument.Parse("""{"version":"manager-processing-v1","kind":"native-demand"}""");
        foreach (var stalls in new[] { false, true })
        {
            // Total productive work lasts longer than a lease. Only silence expires it.
            await File.WriteAllTextAsync(helper, stalls
                ? "console.log('started');setInterval(()=>{},1000);"
                : "let n=0;const t=setInterval(()=>{console.log(++n);if(n===10)clearInterval(t)},40);");
            using var service = new DemandProcessingService(Path.Combine(root, "stall-state"), settings, helperRoot,
                outputStallTimeout: TimeSpan.FromMilliseconds(250));
            var id = service.Begin(metadata.RootElement);
            var context = new DefaultHttpContext(); context.Response.Body = new MemoryStream();
            if (stalls)
            {
                try { await service.Run(id, context); throw new InvalidOperationException("Silent helper did not time out."); }
                catch (TimeoutException ex) { Check(ex.Message.Contains("demand output stalled"), "Output stall lost its stage."); }
            }
            else await service.Run(id, context);
            Check(!Directory.Exists(Path.Combine(root, "stall-state", "processing-jobs", id)), "Stalled helper was not cleaned up.");
        }
    }
}
