using System.Text.Json;

namespace OpenWorld.Release;

// Cross-world demand lives in the mod. Only stored route geometry adds
// separate files to the native city packages.
public sealed record CityPackageLayout(bool StoredRoutes, string? InitialTile)
{
    public static CityPackageLayout Read(string definitionPath)
    {
        using var definition = JsonDocument.Parse(File.ReadAllBytes(definitionPath));
        var root = definition.RootElement;
        var stored = root.GetProperty("demand").TryGetProperty("routeGeometry", out var geometry)
            && geometry.GetString() == "stored-driving-routes-v1";
        return new(stored, root.GetProperty("tileViews").GetProperty("initialTileId").GetString());
    }

    public IEnumerable<string> FilesFor(string tileId)
    {
        yield return "demand_data.json.gz";
        yield return "buildings_index.bin.gz";
        yield return "roads.geojson.gz";
        yield return "runways_taxiways.geojson.gz";
        yield return "tiles.pmtiles";
        if (!StoredRoutes) yield break;
        yield return "driving-routes.idx";
        yield return "driving-routes.bin";
        if (tileId != InitialTile) yield break;
        yield return "cross-driving-routes.idx";
        yield return "cross-driving-routes.bin";
    }
}
