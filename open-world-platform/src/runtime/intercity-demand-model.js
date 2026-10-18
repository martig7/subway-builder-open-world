import { demandPointRadius, modeShareColor } from './cross-demand-model.js';

export const INTERCITY_DEMAND_VERSION = 'label-seeded-intercity-v1';
export const INTERCITY_CONNECTIONS_VERSION = 'intercity-cross-tile-cluster-connections-v2';
const MODES = ['driving', 'walking', 'transit'];
const emptyModes = () => ({ driving: 0, walking: 0, transit: 0 });
const empty = () => ({ type: 'FeatureCollection', features: [] });

/** Keep national demand in compact arrays; expand only selected commutes. */
export class IntercityDemandModel {
  constructor(raw, gatewayLedger = {}, popModeChoices = {}) {
    if (raw?.schemaVersion !== 1 || raw.version !== INTERCITY_DEMAND_VERSION || !Array.isArray(raw.clusters)
      || !Array.isArray(raw.pops) || raw.pointClusters?.length !== raw.points?.length) {
      throw new Error('Unsupported intercity demand artifact');
    }
    this.raw = raw; this.popModeChoices = popModeChoices ?? {};
    this.flowModes = new Map(Object.values(gatewayLedger ?? {}).filter(entry => entry.flow).map(({ flow, modeChoice }) =>
      [`${flow.homeTileId}|${flow.workTileId}|${flow.gatewayId}`, modeChoice]));
    this.clusters = raw.clusters.map(([id, name, longitude, latitude]) => ({
      id, name, location: [longitude, latitude], residents: 0, workers: 0,
      residentModes: emptyModes(), workerModes: emptyModes(), homePops: [], workPops: [],
    }));
    this.globalSummary = { population: 0, pops: 0, modeChoice: emptyModes() };
    raw.pops.forEach((pop, index) => {
      const home = this.clusters[raw.pointClusters[pop[2]]], work = this.clusters[raw.pointClusters[pop[3]]];
      if (!home || !work || home === work || !Number.isFinite(pop[1]) || pop[1] < 0) throw new Error(`Invalid intercity commute: ${pop[0]}`);
      // The preprocessed artifact also contains local city-to-city commutes.
      // This map mode presents only travel across Tile Views, consistently in
      // bubbles, summaries, lists, and connections. Keep original indexes so a
      // selected individual commute still has its precise endpoints.
      if (raw.points[pop[2]][3] === raw.points[pop[3]][3]) return;
      home.homePops.push(index); work.workPops.push(index);
      home.residents += pop[1]; work.workers += pop[1];
      this.globalSummary.population += pop[1];
      this.globalSummary.pops++;
      const modes = this.popModes(pop);
      for (const mode of MODES) {
        home.residentModes[mode] += modes[mode]; work.workerModes[mode] += modes[mode];
        this.globalSummary.modeChoice[mode] += modes[mode];
      }
    });
    this.pointById = new Map(this.clusters.map(cluster => [cluster.id, cluster]));
    this.stats = { points: this.clusters.filter(cluster => cluster.residents + cluster.workers > 0).length,
      population: this.globalSummary.population, pops: this.globalSummary.pops };
    this.report = raw.report;
    this.policy = raw.policy;
  }

  popModes(pop) {
    const choice = this.popModeChoices[pop[0]] ?? this.flowModes.get(
      `${this.raw.points[pop[2]][3]}|${this.raw.points[pop[3]][3]}|${this.raw.gateways?.[pop[4]]}`);
    const total = MODES.reduce((sum, key) => sum + (choice?.[key] ?? 0), choice?.unknown ?? 0);
    return Object.fromEntries(MODES.map(key => [key, total > 0 ? pop[1] * (choice?.[key] ?? 0) / total : 0]));
  }

  pointDetails(pointId, viewMode, offset = 0, limit = 40) {
    const point = this.pointById.get(pointId);
    if (!point) return null;
    const inbound = viewMode === 'workers', indexes = point[inbound ? 'workPops' : 'homePops'];
    return { point, population: point[inbound ? 'workers' : 'residents'], modeChoice: point[inbound ? 'workerModes' : 'residentModes'],
      popCount: indexes.length, pops: indexes.slice(offset, offset + limit).map(index => this.popDetails(index)) };
  }

  summary(viewMode, pointId = null) {
    const point = this.pointById.get(pointId), inbound = viewMode === 'workers';
    return point ? { population: point[inbound ? 'workers' : 'residents'], pops: point[inbound ? 'workPops' : 'homePops'].length,
      modeChoice: point[inbound ? 'workerModes' : 'residentModes'] } : this.globalSummary;
  }

  popDetails(index) {
    const pop = this.raw.pops[index];
    if (!pop || this.raw.points[pop[2]][3] === this.raw.points[pop[3]][3]) return null;
    const endpoint = i => {
      const [id, longitude, latitude, tileId] = this.raw.points[i];
      return { id, location: [longitude, latitude], tileId, clusterName: this.clusters[this.raw.pointClusters[i]].name };
    };
    return { index, id: pop[0], mass: pop[1], home: endpoint(pop[2]), work: endpoint(pop[3]),
      modeChoice: this.popModes(pop), homeDepartureTime: pop[5], workDepartureTime: pop[6],
      drivingSeconds: pop[7], drivingDistance: pop[8], tripType: 'commute' };
  }

  pointFeatures(viewMode, selectedId = null, mode = 'all') {
    const inbound = viewMode === 'workers', field = inbound ? 'workers' : 'residents';
    const modes = inbound ? 'workerModes' : 'residentModes';
    return { type: 'FeatureCollection', features: this.clusters
      .filter(point => point[field] > 0 && (!selectedId || selectedId === point.id)
        && (mode === 'all' || point[modes][mode] > 0))
      .map(point => ({ type: 'Feature', geometry: { type: 'Point', coordinates: point.location },
        properties: { id: point.id, name: point.name, population: mode === 'all' ? point[field] : point[modes][mode],
          baseRadius: demandPointRadius(point[field], viewMode), selected: selectedId === point.id,
          color: modeShareColor(mode === 'all' ? point[modes] : { [mode]: point[modes][mode] }) } })) };
  }

  connections(pointId, viewMode) {
    const cluster = this.pointById.get(pointId), inbound = viewMode === 'workers';
    const indexes = cluster?.[inbound ? 'workPops' : 'homePops'] ?? [];
    const grouped = new Map();
    for (const index of indexes) {
      const pop = this.raw.pops[index], targetIndex = this.raw.pointClusters[pop[inbound ? 2 : 3]];
      const group = grouped.get(targetIndex) ?? { mass: 0, popCount: 0, modes: emptyModes() };
      group.mass += pop[1]; group.popCount++;
      const modes = this.popModes(pop);
      for (const mode of MODES) group.modes[mode] += modes[mode];
      grouped.set(targetIndex, group);
    }
    return { type: 'FeatureCollection', features: [...grouped].flatMap(([targetIndex, group]) => {
      const target = this.clusters[targetIndex], color = modeShareColor(group.modes);
      const origin = inbound ? target : cluster, destination = inbound ? cluster : target;
      return [
        { type: 'Feature', geometry: { type: 'LineString', coordinates: [origin.location, destination.location] },
          properties: { kind: 'connection', mass: group.mass, popCount: group.popCount, color,
            originClusterId: origin.id, destinationClusterId: destination.id, view: INTERCITY_CONNECTIONS_VERSION } },
        { type: 'Feature', geometry: { type: 'Point', coordinates: target.location },
          properties: { kind: inbound ? 'home' : 'work', id: target.id, name: target.name,
            mass: group.mass, color, view: INTERCITY_CONNECTIONS_VERSION } },
      ];
    }) };
  }

  popSelection(index) {
    const pop = this.popDetails(index);
    return !pop ? empty() : { type: 'FeatureCollection', features: [
      { type: 'Feature', geometry: { type: 'LineString', coordinates: [pop.home.location, pop.work.location] },
        properties: { kind: 'pop-line', mass: pop.mass, color: '#ff0000' } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: pop.home.location }, properties: { kind: 'home', color: '#ffffff' } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: pop.work.location }, properties: { kind: 'work', color: '#ff5959' } },
    ] };
  }
}
