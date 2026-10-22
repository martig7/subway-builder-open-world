export const STANDALONE_MAP_VERSION = 'standalone-map-registration-v1';

// Only native city registration and existing file/tile bindings. No World startup.
export function registerStandaloneMap(api, map) {
  if (typeof api?.registerCity !== 'function' || typeof api?.cities?.setCityDataFiles !== 'function'
    || typeof api?.map?.setTileURLOverride !== 'function' || typeof api?.map?.setDefaultLayerVisibility !== 'function'
    || typeof api?.utils?.getCities !== 'function') {
    throw new Error(`${map.name}: the required Subway Builder map API is unavailable`);
  }
  const { code, name, description, population, initialViewState, minZoom } = map;
  const city = { code, name, country: 'US', description, population, initialViewState, minZoom };
  if (!api.utils.getCities().some(existing => existing.code === code)) api.registerCity(city);
  api.cities.setCityDataFiles(code, {
    demandData: `/data/${map.sourceTileId}/demand_data.json.gz`,
    buildingsIndex: `/data/${map.sourceTileId}/buildings_index.bin.gz`,
    roads: `/data/${map.sourceTileId}/roads.geojson.gz`,
    runwaysTaxiways: `/data/${map.sourceTileId}/runways_taxiways.geojson.gz`,
  });
  const tilesUrl = `${map.tileBase}/${map.sourceTileId}/{z}/{x}/{y}.mvt?v=${map.basemapRevision}`;
  api.map.setTileURLOverride({ cityCode: code, tilesUrl, maxZoom: map.maxZoom });
  api.map.setDefaultLayerVisibility(code, { oceanFoundations: false, buildingFoundations: false });
  return Object.freeze({ version: STANDALONE_MAP_VERSION, cityCode: code, sourceTileId: map.sourceTileId, tilesUrl });
}
