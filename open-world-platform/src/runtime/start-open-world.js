import { registerWorldUltraSpeedOwner } from './ultra-speed-ownership.js';
import { registerSchematicContext } from './schematic-context.js';
import { createDemandExtensionRuntime, demandContextRegistry } from './demand-context.js';
import { LOAD_DIAGNOSTICS_VERSION, WorldTileRuntime } from './world-tile-runtime.js';
import { CROSS_ROUTING_CACHE_VERSION } from './cross-tile-mode-choice.js';
import {
  readLiveSubwayBuilderCityCode,
  SUBWAY_BUILDER_CITY_AUTHORITY_VERSION,
  NATIVE_TILE_SNAPSHOT_COPY_VERSION,
  SubwayBuilderGameAdapter,
  nativeRoutePanelBindings,
} from './adapters/subway-builder-game-adapter.js';
import { attachUltraRoutePanel, ULTRA_ROUTE_PANEL_VERSION } from './ui/ultra-route-statistics.js';
import { ModStorageWorldStateAdapter } from './adapters/mod-storage-world-state-adapter.js';
import { SerializedStorageAdapter } from './adapters/serialized-storage-adapter.js';
import {
  DurableStorageAdapter,
  IndexedDbRecordStore,
} from './adapters/durable-storage-adapter.js';
import { HashCityNavigationAdapter } from './adapters/hash-city-navigation-adapter.js';
import { registerCrossDemandViewer } from './ui/cross-demand-viewer.js';
import { registerNetworkProjectionOverlay } from './ui/network-projection-overlay.js';
import { EmbeddedTilePackageAdapter, resolveRendererDataUrl, assertNativeDemandMemoryBudget } from './embedded-tile-package-adapter.js';
import { createStartupDemandSettlement } from './startup-demand-settlement.js';
import { createActiveDemandPreparation } from './active-demand-preparation.js';
import { createDerivedDemandCache, createDerivedDemandDiskStore, STARTUP_DERIVED_DEMAND_CACHE_VERSION } from './derived-demand-cache.js';
import { createOpenWorldCatalog } from './open-world-catalog.js';
import { createOpenWorldCityRegistration } from './open-world-city-registration.js';
import { createDailyModeShareInvalidation, registerCrossTileClockHooks, registerModeShareInvalidationHooks } from './mode-share-hook-policy.js';
import {
  installTransientLayerOrderConsoleFilter,
  stabilizeMapLayerMoves,
} from './map-layer-stability.js';
import { relaxMapZoomLimits } from './map-zoom-limits.js';
import { registerGeographicContextOverlay } from './ui/geographic-context-overlay.js';
import { createWorldVegetationLoader } from './ui/world-vegetation.js';
import { registerRenderDistanceToolbar } from './ui/render-distance-panel.js';
import { createStationNameRepair } from './station-name-repair.js';
import {
  refreshCityScopedMapArtifacts,
  syncCityScopedMapControllers,
} from './ui/city-scoped-map-controllers.js';
import {
  WorldIdentityResolver,
  WORLD_IDENTITY_BINDING_VERSION,
  worldIdentityLoadOptions,
} from './world-identity.js';
import { createNativeSaveLifecycle } from './autosave-hook-guard.js';
import { installDrivingRoutePathFetch } from './driving-route-path-server.js';
import { NativeRevenueAccrual } from './native-revenue-accrual.js';
import { stageNativeRecovery } from './native-reload-recovery.js';
import { installNativeSavedReloadGuard } from './native-saved-reload-guard.js';
import { findNativeAutosaveRef, installNativeAutosaveIdleGuard } from './native-autosave-idle-guard.js';
import { findNativeZoomBinding, installNativeZoomRefreshGuard } from './native-zoom-refresh-guard.js';
import { createPrototypeSaveController } from './prototype-save-controller.js';
import { createManagerProcessing } from './manager-processing.js';
import { createManagerStationNaming } from './manager-station-naming.js';
import { sharedNativeDemandEvaluator } from './embedded-tile-package-adapter.js';
import { PROTOTYPE_SAVE_READINESS_VERSION, prototypeSaveBusyReason } from './prototype-save-readiness.js';
import { createOpenWorldRoutePaths } from './route-path-controller.js';
import { storedRouteLoader } from './stored-route-paths.js';
import { createCrossModeShareEvaluator } from './cross-mode-share-evaluator.js';
import { monitorSharedTileServerHealth } from './tile-server-health.js';
import { createCachedSimulation, usesSimulationHost } from './cached-simulation.js';
import { createCompactDemandForecast, compactRevenueProfile } from './compact-demand-forecast.js';
import { NATIVE_EXPENSE_LENGTH_VERSION } from './native-finance-model.js';
import { createTileSimulationHandoff, TILE_SIMULATION_HANDOFF_VERSION } from './tile-simulation-handoff.js';
import { createRuntimeModePreferences } from './runtime-mode-preferences.js';
import { createNativeRoadLabelSourceGuard } from './native-road-label-source.js';
import { registerIntercityTrains } from './intercity-trains.js';
import { yieldBrowserPaint, runFrameBudgeted } from './frame-budget.js';
import { routeLoadStatisticsSteps, routeLoadStatisticsView } from './route-load-statistics.js';
import { installRendererMemoryDiagnostics } from './renderer-memory-diagnostics.js';
import { installRendererDebugRecorder } from './renderer-debug-recorder.js';
import { createRendererTileCacheBudget } from './renderer-tile-cache-budget.js';
import { installNativeCommuteWorkerBudget } from './native-commute-worker-budget.js';
import { installNativeArrowWorkerBridge } from './native-arrow-worker-bridge.js';
import { installNativeDemandSubscriptionGuard } from './native-demand-subscription-guard.js';
import { createNativeConstructionReader, createNativeConstructionPreviewScheduler } from './native-construction-preview.js';
import { installEarlyNativeMapLayerGuard } from './native-map-layer-preload.js';
import { bootstrapSavedDemandForecast, checkpointSavedDemandForecast } from './saved-demand-forecast.js';
import { NATIVE_RELIABILITY_SNAPSHOT_VERSION } from './native-reliability-snapshot.js';
import { NATIVE_DIRECTED_TRACK_SEARCH_VERSION } from './native-directed-track-search.js';
import { prepareTileOwnership } from './tile-ownership.js';
import { prepareForeignGrowthCandidates } from './foreign-growth-candidates.js';

export const RUNTIME_AUDIT_VERSION = 'runtime-audit-game-1.7.2-v1';
export const INDUCED_CROSS_DEMAND_VERSION = 'open-world-induced-cross-demand-v1-2026-10-06';

export const OPEN_WORLD_PLATFORM_RELEASE = 'open-world-platform-v1';
export const STARTUP_MAP_RECOVERY_VERSION = 'startup-map-recovery-v1';
export const NATIVE_STARTUP_READINESS_VERSION = 'native-load-before-world-startup-v2-session';
export const TILE_SWITCH_PRESENTATION_VERSION = 'tile-switch-paint-before-handoff-v2';
export const OPEN_WORLD_MAX_TRACK_LENGTH_METERS = 100_000;

export function startOpenWorld({
  definition,
  catalogSource,
  boundaryOverlay = null,
  artifacts,
  subwayBuilderHost = globalThis.SubwayBuilderAPI,
  workerSources = {},
  authoritativeCityCode: initialAuthoritativeCityCode = null,
} = {}) {
  const worldVegetationLoader = createWorldVegetationLoader(artifacts?.worldVegetationGzipBase64);
  if (!definition?.identity?.worldId || !definition?.runtime?.diagnosticNamespace) {
    throw new Error('startOpenWorld requires a validated World Definition');
  }
  if (!artifacts?.commuteCatalog || !artifacts?.crossDemandGzipBase64) {
    throw new Error('startOpenWorld requires embedded world demand artifacts');
  }
  // Capture native pool creation during save load, including when this World
  // is still dormant in the menu. Existing logical workers survive mod reload.
  const nativeCommuteWorkers = installNativeCommuteWorkerBudget();
  const nativeArrowBridge = installNativeArrowWorkerBridge();
  const nativeMapLayerPreload = installEarlyNativeMapLayerGuard();
  const namespace = definition.runtime.diagnosticNamespace;
  const logLabel = `[${definition.identity.name}]`;
  const PENDING_NAVIGATION_KEY = `${namespace}:pending-navigation`;
  const PENDING_PERFORMANCE_KEY = `${namespace}:pending-performance`;
  const DIAGNOSTICS_KEY = 'diagnostics:tile-transitions';
  const CURRENT_CANONICAL_WORLD_ID = definition.identity.worldId;
  const DURABLE_STORAGE_VERSION = 'open-world-sidecar-indexeddb-v1';
  const DURABLE_STORAGE_DATABASE = definition.runtime.storageNamespace;
  const SAVE_AUTHORITY_VERSION = 'native-save-authority-v1';
  const globalStem = namespace.replace(/-([a-z0-9])/g, (_, character) => character.toUpperCase());
  const { tileCatalog, tileById } = createOpenWorldCatalog({ definition, catalogSource, boundaryOverlay });
  const {
    refreshPilotCityBindings,
    registerPilotCities,
    repairPilotMapCamera,
    repairPilotMapTileSource,
    tileUrl,
  } = createOpenWorldCityRegistration({ definition, tileCatalog });
  const api = subwayBuilderHost;
  if (!api) throw new Error(`${logLabel} SubwayBuilderAPI is unavailable`);
  const nativeDemandSubscription = installNativeDemandSubscriptionGuard({ React: api.utils?.React });
  const readConstructionStart = createNativeConstructionReader();
  // Permit intercity rail segments up to 100 km through the native rules API.
  api.modifyConstants?.({ MAX_TRACK_LENGTH: OPEN_WORLD_MAX_TRACK_LENGTH_METERS });
  // The native construction/purchase menus need types even at the main menu,
  // before this consumer becomes the active World or a native save is loaded.
  const intercityTrains = registerIntercityTrains(api);
  const tileBase = globalThis[definition.runtime.tileBaseGlobal]
    ?? `http://127.0.0.1:${definition.runtime.tileServerPort}`;
  const registration = registerPilotCities(api, { tileBase });
  const dormantRuntimeKey = `__${globalStem}DormantRuntimeV1__`;
  const activeRuntimeKey = `__${globalStem}ActiveRuntimeV1__`;
  const previousRuntime = globalThis[activeRuntimeKey];
  const previousHandoff = previousRuntime?.diagnostics?.tileSimulationHandoff;
  const modePreferences = createRuntimeModePreferences({
    modId: definition.identity.manifestId,
    initialChoices: previousRuntime?.modePreferences?.snapshot?.() ?? (previousRuntime ? {
      ultraHighSpeed: ['staging', 'queued', 'preparing', 'restoring', 'error'].includes(previousHandoff?.status)
        ? previousHandoff.requested : previousRuntime.cachedSimulation?.snapshot?.().enabled,
      experimentalAutosaves: previousRuntime.diagnostics?.prototypeSaveWriter?.snapshot?.().experimentalEnabled
        ?? previousRuntime.diagnostics?.prototypeSaveWriter?.snapshot?.().enabled,
    } : undefined),
  });
  previousRuntime?.dispose?.();
  const releaseUltraSpeedOwner = registerWorldUltraSpeedOwner(definition.identity.manifestId, registration.cities);
  const startupCityCode = typeof initialAuthoritativeCityCode === 'string'
    && initialAuthoritativeCityCode
    ? initialAuthoritativeCityCode
    : readLiveSubwayBuilderCityCode({ api });

  if (!registration.cities.includes(startupCityCode)) {
    globalThis[dormantRuntimeKey]?.dispose?.();
    const subscriptions = [];
    let dormantController = null;
    let activeController = null;
    const dispose = () => {
      releaseUltraSpeedOwner();
      for (const unsubscribe of subscriptions.splice(0)) {
        try { unsubscribe?.(); } catch {}
      }
      if (globalThis[dormantRuntimeKey] === dormantController) delete globalThis[dormantRuntimeKey];
    };
    const activate = (event, payload, cityCode = readLiveSubwayBuilderCityCode({ api })) => {
      if (!registration.cities.includes(cityCode)) return null;
      if (!activeController) {
        dispose();
        activeController = startOpenWorld({
          definition,
          catalogSource,
          boundaryOverlay,
          artifacts,
          subwayBuilderHost: api,
          workerSources,
          authoritativeCityCode: cityCode,
        });
      }
      if (event === 'game-init') return activeController?.lifecycle?.gameInit?.();
      if (event === 'game-loaded') return activeController?.lifecycle?.gameLoaded?.(payload);
      if (event === 'city-load') {
        // City discovery can precede loadSave applying its selected payload.
        // The native loaded/init hooks authorize adopting identity and demand.
        return activeController?.lifecycle?.cityLoad?.(cityCode);
      }
      return activeController;
    };
    subscriptions.push(
      api.hooks.onGameInit?.(() => activate('game-init')),
      api.hooks.onGameLoaded?.((saveName) => activate('game-loaded', saveName)),
      api.hooks.onCityLoad?.((cityCode) => activate('city-load', null, cityCode)),
    );
    dormantController = Object.freeze({
      platformRelease: OPEN_WORLD_PLATFORM_RELEASE,
      definition,
      registration,
      intercityTrains,
      status: 'dormant',
      dispose,
    });
    globalThis[dormantRuntimeKey] = dormantController;
    console.info(`${logLabel} dormant until a registered city becomes active`, {
      activeCityCode: startupCityCode,
      cities: registration.cities,
    });
    return dormantController;
  }

  globalThis[dormantRuntimeKey]?.dispose?.();
  delete globalThis[dormantRuntimeKey];

  if (typeof globalThis.window !== 'undefined') {
    void monitorSharedTileServerHealth({
      tileBase,
      fetchImpl: globalThis.fetch?.bind(globalThis),
      notify: (...args) => api.ui?.showNotification?.(...args),
      documentObject: globalThis.document,
    });
  }

  function heapBytes() {
    return Number(globalThis.performance?.memory?.usedJSHeapSize) || null;
  }

  function readPendingPerformance() {
    try { return JSON.parse(globalThis.sessionStorage?.getItem(PENDING_PERFORMANCE_KEY) ?? 'null'); } catch { return null; }
  }

  function writePendingPerformance(value) {
    globalThis.sessionStorage?.setItem(PENDING_PERFORMANCE_KEY, JSON.stringify(value));
  }

  for (const staleNamespace of new Set(['nec-corridor', namespace])) {
    api.ui?.unregisterComponent?.('top-bar', `${staleNamespace}-world-saves`);
  }
  api.ui?.unregisterComponent?.('main-menu', `${namespace}-world-saves-home`);
  installTransientLayerOrderConsoleFilter();
  stabilizeMapLayerMoves(api.utils?.getMap?.());
  relaxMapZoomLimits(api.utils?.getMap?.(), { sourceMinZoom: tileCatalog.basemapMinZoom });
  const generationKey = `__${globalStem}Generation__`;
  const generation = (Number(globalThis[generationKey]) || 0) + 1;
  globalThis[generationKey] = generation;
  let moduleDisposed = false;
  const isCurrent = () => !moduleDisposed && globalThis[generationKey] === generation;
  const hookDisposers = [];
  const ownedHooks = Object.fromEntries([
    'onGameInit', 'onGameLoaded', 'onGameSaved', 'onMapReady', 'onCityLoad',
    'onHourChange', 'onDayChange', 'onScheduleChange', 'onTicketPriceChanged', 'onFareGroupsChanged', 'onGameEnd',
  ].map(name => [name, callback => {
    const unsubscribe = api.hooks[name]?.(callback);
    if (typeof unsubscribe === 'function') hookDisposers.push(unsubscribe);
    return unsubscribe;
  }]));
  let authoritativeCityCode = registration.cities.includes(initialAuthoritativeCityCode)
    ? initialAuthoritativeCityCode
    : null;
  let storeConfirmedAuthoritativeCity = authoritativeCityCode != null
    && readLiveSubwayBuilderCityCode({ api }) === authoritativeCityCode;
  let rejectUnsignaledStoreCityChanges = false;
  let navigation = null;
  const currentCityCode = (observedCityCode = null) => {
    const liveCityCode = readLiveSubwayBuilderCityCode({ api });
    if (typeof observedCityCode === 'string' && observedCityCode) {
      rejectUnsignaledStoreCityChanges = false;
      authoritativeCityCode = observedCityCode;
      storeConfirmedAuthoritativeCity = liveCityCode === observedCityCode;
      return observedCityCode;
    }
    const pendingCityCode = navigation?.pending?.()?.tileId;
    if (typeof pendingCityCode === 'string' && pendingCityCode) return pendingCityCode;
    if (typeof authoritativeCityCode === 'string' && authoritativeCityCode) {
      if (liveCityCode === authoritativeCityCode) storeConfirmedAuthoritativeCity = true;
      else if (storeConfirmedAuthoritativeCity && liveCityCode && !rejectUnsignaledStoreCityChanges) {
        // Once Zustand has confirmed an authoritative event, an unsuppressed
        // later store change is a new lifecycle state even if the public
        // getter is stale.
        authoritativeCityCode = liveCityCode;
      }
      return authoritativeCityCode;
    }
    return liveCityCode;
  };
  const loadTrace = (event, details = {}) => console.log(
    `[DEBUG-${namespace.toUpperCase()}-LOAD-CLASSIFY]`,
    event,
    { generation, capturedAt: Date.now(), ...details },
  );
  loadTrace('generation.installed', {
    currentGeneration: globalThis[generationKey],
    cityCode: currentCityCode(),
    saveName: api.gameState.getSaveName?.() ?? null,
    nativeSessionId: api.gameState.getGameSessionId?.() ?? null,
  });
  const nativeSaveLifecycle = createNativeSaveLifecycle({
    sessionStorage: globalThis.sessionStorage,
    storageKey: `${namespace}:pending-native-save-echo`,
    trace: loadTrace,
  });
  const rawStorage = api.storage?.scoped?.();
  const durableStorageKey = `__${globalStem}DurableStorageV1__`;
  let durableStorage = globalThis[durableStorageKey];
  if (!durableStorage && typeof globalThis.indexedDB?.open === 'function') {
    durableStorage = new DurableStorageAdapter({
      recordStore: new IndexedDbRecordStore({
        indexedDB: globalThis.indexedDB,
        databaseName: DURABLE_STORAGE_DATABASE,
      }),
      // The old 80+ MB scoped document is migration input only. New values,
      // updates, tombstones, and maintenance all go to individual IDB records.
      legacyStorage: rawStorage,
    });
    globalThis[durableStorageKey] = durableStorage;
  }
  if (!durableStorage && rawStorage) {
    console.warn(`${logLabel} IndexedDB is unavailable; using legacy shared-document storage`);
    durableStorage = rawStorage;
  }
  globalThis[`__${globalStem}StorageDiagnostics__`] = {
    version: DURABLE_STORAGE_VERSION,
    backend: durableStorage === rawStorage ? 'legacy-scoped-document' : 'indexeddb-per-record',
    legacyReadOnly: Boolean(rawStorage && durableStorage !== rawStorage),
  };
  const storageCoordinatorKey = '__nyStateScopedStorageCoordinator__';
  const storageCoordinator = globalThis[storageCoordinatorKey] ??= { tail: Promise.resolve() };
  const storage = durableStorage
    ? new SerializedStorageAdapter({ storage: durableStorage, coordinator: storageCoordinator })
    : durableStorage;
  const identities = new WorldIdentityResolver({
    storage,
    fallbackWorldId: namespace,
    canonicalWorldId: CURRENT_CANONICAL_WORLD_ID,
  });
  const game = new SubwayBuilderGameAdapter({ api, nativeSaveLifecycle });
  const electron = globalThis.window?.electron ?? globalThis.electron;
  const nativeReloadRecovery = installNativeSavedReloadGuard({
    globalObject: globalThis,
    electron,
    location: globalThis.location,
    getSessionId: () => api.gameState.getGameSessionId?.(),
    getCityCode: () => currentCityCode(),
    getLoadedSave: () => game.nativeSaveReference(),
  });
  const revenueAccrual = new NativeRevenueAccrual({ adapter: game });
  navigation = new HashCityNavigationAdapter({
    tileIds: registration.tileIds,
    pendingKey: PENDING_NAVIGATION_KEY,
  });
  const routePathRuntimeKey = `__${globalStem}RoutePathRuntimeV1__`;
  globalThis[routePathRuntimeKey]?.dispose?.();
  delete globalThis[routePathRuntimeKey];
  const managerProcessing = createManagerProcessing({ baseUrl: `http://127.0.0.1:${definition.runtime.tileServerPort}` });
  const tilePackages = new EmbeddedTilePackageAdapter(registration.tileIds, artifacts, {
    tileById,
    worldLabel: definition.identity.name,
    loadCityData: api.utils?.loadCityData?.bind(api.utils),
    fetchData: globalThis.fetch?.bind(globalThis),
    resolveDataUrl: (path) => resolveRendererDataUrl(path),
    nativeDemandWorkerSource: workerSources.nativeDemandEvaluator ?? null,
    managerProcessing,
  });
  const derivedDemandCache = createDerivedDemandCache({ store: createDerivedDemandDiskStore({ namespace: definition.identity.manifestId }) });
  const activeDemandPreparation = workerSources.nativeDemandEvaluator ? createActiveDemandPreparation({ game,
    getState: () => game.callbacks.getState(), workerSource: workerSources.nativeDemandEvaluator,
    evaluator: sharedNativeDemandEvaluator(workerSources.nativeDemandEvaluator, managerProcessing), managerProcessing,
    admit: () => demandExtensions.admit(),
    getDemandRevisionKey: tileId => demandExtensions.cacheKeyFor(tileId) }) : null;
  if (activeDemandPreparation) tilePackages.prepareActiveNativeDemand = activeDemandPreparation.prepare;
  let latestMap = api.utils?.getMap?.() ?? null;
  let nativeZoomRefreshGuard = null, nativeZoomRefreshMap = null, nativeConstructionPreview = null;
  function detachNativeZoomRefreshGuard() {
    nativeZoomRefreshGuard?.dispose();
    nativeZoomRefreshGuard = null;
    nativeZoomRefreshMap = null;
    nativeConstructionPreview = null;
  }
  function attachNativeZoomRefreshGuard() {
    const map = latestMap;
    if (!map || map._removed || !isCurrent() || !ownsCurrentCity()) return;
    if (nativeZoomRefreshGuard?.installed && nativeZoomRefreshMap === map) return;
    detachNativeZoomRefreshGuard();
    const binding = findNativeZoomBinding(map);
    const getIdentity = () => isCurrent() && latestMap === map && ownsCurrentCity()
      ? `${api.gameState.getGameSessionId?.()}:${currentCityCode()}:${loadEpoch}` : null;
    nativeConstructionPreview = createNativeConstructionPreviewScheduler({ map, readContext: () => ({
      ...readConstructionStart(), action: binding?.readUserAction?.(), identity: getIdentity(),
    }) });
    nativeZoomRefreshGuard = installNativeZoomRefreshGuard({ ...binding, map, getIdentity,
      constructionPreview: nativeConstructionPreview });
    if (!nativeZoomRefreshGuard.installed) nativeConstructionPreview.dispose();
    nativeZoomRefreshMap = map;
  }
  let autosaveIdleGuard = null, autosaveIdleMap = null;
  const noteAutosaveMapMovement = () => autosaveIdleGuard?.noteMovement?.();
  const noteMapMoveStart = () => rendererMemory.recordActivity('map.move.start', { tileId: currentCityCode() });
  const noteMapMoveEnd = () => rendererMemory.recordActivity('map.move.end', { tileId: currentCityCode() });
  function detachAutosaveIdleGuard() {
    autosaveIdleMap?.off?.('move', noteAutosaveMapMovement);
    autosaveIdleMap?.off?.('movestart', noteMapMoveStart);
    autosaveIdleMap?.off?.('moveend', noteMapMoveEnd);
    autosaveIdleGuard?.dispose();
    autosaveIdleGuard = null;
    autosaveIdleMap = null;
  }
  function attachAutosaveIdleGuard() {
    if (!latestMap || !ownsCurrentCity()) return;
    if (autosaveIdleGuard?.installed && autosaveIdleMap === latestMap) return;
    detachAutosaveIdleGuard();
    autosaveIdleGuard = installNativeAutosaveIdleGuard({
      ref: findNativeAutosaveRef(),
      isMoving: () => Boolean(latestMap?.isMoving?.()),
      getIdentity: () => ownsCurrentCity() ? `${api.gameState.getGameSessionId?.()}:${currentCityCode()}` : null,
      onActivity: (stage, details) => rendererMemory.recordActivity(stage, details),
      invoke: native => prototypeSaveWriter.invoke(native),
    });
    autosaveIdleMap = latestMap;
    autosaveIdleMap.on?.('move', noteAutosaveMapMovement);
    autosaveIdleMap.on?.('movestart', noteMapMoveStart);
    autosaveIdleMap.on?.('moveend', noteMapMoveEnd);
  }
  let navigationCamera = null;
  function rememberNavigationCamera(pending) {
    if (!pending?.from || !pending.tileId) return;
    const key = pending.transitionId ?? `${pending.from}->${pending.tileId}`;
    if (navigationCamera?.key !== key) navigationCamera = { key, tileId: pending.tileId, maps: new WeakSet() };
  }
  rememberNavigationCamera(navigation.pending());
  let crossDemandController = null;
  let projectionOverlayController = null;
  let geographicContextController = null;
  let gridTileSwitchingId = null;
  let tileSourceStyleHandler = null;
  let renderDistanceToolbarRegistered = false;
  const diagnostics = globalThis[`__${globalStem}Diagnostics__`] = {
    async inspectCrossDemandCalculation(popId) {
      if (!ready || moduleDisposed) return null;
      const demand = await runtime.getCrossDemand(runtime.getActiveTileId());
      const index = demand?.pops?.findIndex(pop => pop[0] === popId) ?? -1;
      return index < 0 ? null : runtime.inspectCrossTileModeChoice(demand, index);
    },
    managerProcessing: managerProcessing.snapshot,
    nativeExpenseLengthVersion: NATIVE_EXPENSE_LENGTH_VERSION,
    inducedCrossDemandVersion: INDUCED_CROSS_DEMAND_VERSION,
    activeDemandPreparation: activeDemandPreparation?.snapshot,
    derivedDemandCacheVersion: STARTUP_DERIVED_DEMAND_CACHE_VERSION,
    derivedDemandCache: derivedDemandCache.snapshot,
    nativeCommuteWorkers: nativeCommuteWorkers?.snapshot,
    nativeArrowBridge: nativeArrowBridge?.snapshot,
    nativeMapLayerPreload: nativeMapLayerPreload?.snapshot,
    nativeDemandSubscription: nativeDemandSubscription?.snapshot,
    nativeConstructionPreview: () => nativeConstructionPreview?.snapshot?.() ?? { installed: false },
    prototypeSaveReadinessVersion: PROTOTYPE_SAVE_READINESS_VERSION,
    intercityTrains,
    runtimeAuditVersion: RUNTIME_AUDIT_VERSION,
    generation,
    platformRelease: OPEN_WORLD_PLATFORM_RELEASE,
    startupMapRecoveryVersion: STARTUP_MAP_RECOVERY_VERSION,
    nativeStartupReadinessVersion: NATIVE_STARTUP_READINESS_VERSION,
    cityAuthorityVersion: SUBWAY_BUILDER_CITY_AUTHORITY_VERSION,
    worldDefinitionHash: artifacts.worldDefinitionHash ?? null,
    saveAuthorityVersion: SAVE_AUTHORITY_VERSION,
    hotReloadDraftCacheVersion: 2,
    loadDiagnosticsVersion: LOAD_DIAGNOSTICS_VERSION,
    registeredAt: Date.now(),
    transitions: [],
    autosaves: [],
    latestAutosave: null,
    authoritativeLoads: [],
    identityBindingVersion: WORLD_IDENTITY_BINDING_VERSION,
    snapshotCopyVersion: NATIVE_TILE_SNAPSHOT_COPY_VERSION,
    reliabilitySnapshotVersion: NATIVE_RELIABILITY_SNAPSHOT_VERSION,
    directedTrackSearchVersion: NATIVE_DIRECTED_TRACK_SEARCH_VERSION,
    latestAuthoritativeLoad: null,
    latest: null,
  };
  let authoritativeLoadSequence = 0;
  function createAuthoritativeLoadTraceId(kind, tileId, nativeSessionId) {
    authoritativeLoadSequence += 1;
    return `${generation}:${authoritativeLoadSequence}:${kind}:${tileId ?? 'unknown'}:${nativeSessionId ?? 'unknown'}`;
  }
  function recordAuthoritativeLoad(event) {
    const entry = {
      sequence: diagnostics.authoritativeLoads.length + 1,
      capturedAt: Date.now(),
      ...event,
    };
    diagnostics.latestAuthoritativeLoad = entry;
    diagnostics.authoritativeLoads.push(entry);
    if (diagnostics.authoritativeLoads.length > 250) diagnostics.authoritativeLoads.splice(0, 50);
    return entry;
  }
  const capability = game.probe();
  diagnostics.capability = capability;
  diagnostics.crossRoutingVersion = CROSS_ROUTING_CACHE_VERSION;
  if (!capability.supported) {
    console.error(`${logLabel} Unsupported game/API seam; no mutations performed`, capability);
    api.ui?.showNotification?.(`${definition.identity.name} disabled: incompatible game seam`, 'error');
    return;
  }
  const tileCacheBudget = createRendererTileCacheBudget();
  tileCacheBudget.attach(registration.cities.includes(currentCityCode()) ? latestMap : null);
  let lastMemoryLogAt = -Infinity, lastMemoryPressure = null;
  const rendererMemory = installRendererMemoryDiagnostics({
    onSample: sample => {
      nativeCommuteWorkers?.updateMemory(sample);
      tileCacheBudget.updatePressure(sample.pressure);
      const pressureChanged = sample.pressure !== lastMemoryPressure;
      lastMemoryPressure = sample.pressure;
      if (!sample.available || (sample.at - lastMemoryLogAt < 30_000
        && !(pressureChanged && ['elevated', 'high'].includes(sample.pressure)))) return;
      lastMemoryLogAt = sample.at;
      // A tiny native-log breadcrumb survives renderer reloads without retaining
      // snapshots or synchronously persisting a large history in localStorage.
      try {
        const result = electron?.logInfo?.('[OpenWorld renderer memory] ' + JSON.stringify({
          at: sample.at, usedBytes: sample.usedBytes, limitBytes: sample.limitBytes,
          headroomBytes: sample.headroomBytes, pressure: sample.pressure,
          activity: sample.activity, activityAgeMs: sample.activityAgeMs, gapMs: sample.gapMs,
        }));
        result?.catch?.(() => {});
      } catch {}
    },
  });
  diagnostics.rendererMemory = rendererMemory.snapshot;
  let rendererRecorder = null;
  if (typeof globalThis.window !== 'undefined') {
    // Diagnostics are optional when a developer overrides the local tile URL.
    try {
      rendererRecorder = installRendererDebugRecorder({
        baseUrl: tileBase,
        getSnapshot: rendererMemory.snapshot,
        onHeapMeasurement: rendererMemory.acceptHeapMeasurement,
        getContext: () => {
          const center = latestMap?.getCenter?.();
          return { manifestId: definition.identity.manifestId, cityCode: currentCityCode(),
            zoom: latestMap?.getZoom?.(), longitude: center?.lng, latitude: center?.lat };
        },
      });
    } catch { /* An unavailable recorder must not prevent game startup. */ }
  }
  diagnostics.rendererRecorder = () => rendererRecorder?.snapshot() ?? { status: 'unavailable' };
  diagnostics.tileCacheBudget = tileCacheBudget.snapshot;
  rendererMemory.recordActivity('runtime.attached', { tileId: currentCityCode() });
  let session = null;
  let schematicContext = null;
  diagnostics.nativeNetworkMode = game.activateCanonicalNativeNetworkMode();
  diagnostics.trackGroupLoadGuard = game.installTrackGroupLoadGuard();
  diagnostics.simulationPerformance = game.installSimulationPerformanceDiagnostics();

  const worldState = new ModStorageWorldStateAdapter({
    storage,
    diagnostics: recordAuthoritativeLoad,
    financeMode: 'blind',
  });
  const runtime = new WorldTileRuntime({
    game,
    tilePackages,
    tileIds: registration.tileIds,
    tileCatalog,
    worldState,
    revenueAccrual,
    derivedDemandCache,
    getNativeSessionId: () => api.gameState.getGameSessionId?.() ?? null,
    // Subway Builder's canonical native topology remains loaded across Open World
    // tiles and is the sole authority for every operating/infrastructure cost.
    backgroundNativeExpenses: false,
    evaluateCrossModeShares: (input) => {
      if (!session) throw new Error('Open World session ended before demand evaluation');
      return session.crossModeShares.evaluate(input);
    },
    initialWorld: { activeTileId: definition.tileViews.initialTileId, wallet: 1_000_000, cohorts: [] },
    telemetry: (event) => {
      if (event?.phase === 'authoritative-load') {
        recordAuthoritativeLoad(event);
        return;
      }
      if (event?.phase === 'startup-performance') diagnostics.startupRuntime = event;
      console.debug(logLabel, event);
    },
  });
  diagnostics.revenueSnapshot = async () => ({
    ...await runtime.inspectNativeRevenue(),
    lifecycle: { ready, settlementReady, currentGeneration: isCurrent(), observedCityCode: currentCityCode() },
    latestSettlement: diagnostics.latestSettlement ?? null,
  });
  const stageTransition = runtime.stageNavigationTransition.bind(runtime);
  runtime.stageNavigationTransition = async (tileId, options = {}) => {
    const sample = {
      fromTileId: runtime.getActiveTileId(),
      toTileId: tileId,
      startedAt: Date.now(),
      startHeapBytes: heapBytes(),
    };
    writePendingPerformance(sample);
    const resumeRecoveryCheckpoint = await nativeReloadRecovery.suspendForTileNavigation?.();
    try {
      const requestedRecoveryStage = options.stageNativeRecovery;
      const result = await stageTransition(tileId, {
        ...options,
        stageNativeRecovery: async (snapshot, transition) => {
          const stages = [];
          try {
            const saveStageStarted = Date.now();
            stages.push(await stageNativeRecovery({
              electron,
              snapshot,
              sourceCityCode: transition.from,
              destinationCityCode: transition.to,
              reason: 'tile-navigation',
              transitionId: transition.transitionId,
            }));
            sample.nativeSaveTransport = stages[0]?.transport ?? 'native';
            sample.nativeSaveStageMilliseconds = Date.now() - saveStageStarted;
            if (typeof requestedRecoveryStage === 'function') {
              stages.push(await requestedRecoveryStage(snapshot, transition));
            }
          } catch (error) {
            for (const stage of stages.reverse()) {
              try { await stage?.rollback?.(); } catch {}
            }
            throw error;
          }
          return {
            nativeHandoff: stages[0]?.nativeHandoff,
            async rollback() {
              for (const stage of [...stages].reverse()) await stage?.rollback?.();
            },
          };
        },
      });
      // A save load or game end can replace the owner while staging awaits
      // native/storage work. Its late result cannot change the new readiness.
      if (options.isCurrent?.() === false) return result;
      if (result?.status === 'reload-required') {
        // Native city teardown begins after this promise resolves and emits
        // route/schedule hooks before onCityLoad. Treat that whole interval as
        // an internal view transition, not as a player network edit.
        ready = false;
        schematicContext?.refresh();
        settlementReady = false;
        demandContext?.refresh();
      } else {
        resumeRecoveryCheckpoint?.();
      }
      writePendingPerformance({ ...sample, stagedAt: Date.now(), transitionId: result.transitionId });
      return result;
    } catch (error) {
      resumeRecoveryCheckpoint?.();
      globalThis.sessionStorage?.removeItem(PENDING_PERFORMANCE_KEY);
      throw error;
    }
  };

  let started = false;
  let ready = false;
  let settlementReady = false;
  let demandContext = null;
  let loadEpoch = 0;
  let tileOwnership = null, tileOwnershipPromise = null, foreignGrowthPromise = null;
  const ensureOwnership = () => tileOwnershipPromise ??= prepareTileOwnership({
    definition, catalogSource, ownershipGzipBase64: artifacts.tileOwnershipGzipBase64,
  }, { sliceMs: 5, isCancelled: () => !isCurrent(), yieldFn: yieldBrowserPaint }).then(handle => {
    if (!handle || !isCurrent()) throw new Error('Tile ownership preparation was superseded');
    tileOwnership = handle;
    diagnostics.tileOwnership = { version: handle.version, key: handle.key, status: 'ready' };
    return handle;
  });
  const foreignGrowthCandidates = async (context, options) => {
    const ownership = await ensureOwnership();
    foreignGrowthPromise ??= prepareForeignGrowthCandidates({ tilePackages, tileId: context.tileId, ownership },
      { sliceMs: 5, isCancelled: () => !isCurrent(), yieldFn: yieldBrowserPaint });
    const candidates = await foreignGrowthPromise;
    if (!candidates || !isCurrent()) throw new Error('Foreign growth preparation was superseded');
    return candidates.query({ ...options, tileId: context.tileId });
  };
  let lastCrossDemandKey = null;
  const ownsCurrentCity = (cityCode = currentCityCode()) => registration.cities.includes(cityCode);
  const demandExtensions = createDemandExtensionRuntime({
    api, game, storage,
    getOwnership: () => tileOwnership,
    readGrowthCandidates: foreignGrowthCandidates,
    readContext: () => {
      const cityCode = currentCityCode();
      const tile = tileCatalog.tiles.find(tile => (tile.gameCityCode ?? tile.id) === cityCode);
      if (!isCurrent() || !ownsCurrentCity(cityCode) || !tile) return null;
      return {
        providerId: definition.identity.manifestId, definitionId: definition.identity.worldId,
        resolvedWorldId: runtime.getWorldId(), tileId: tile.id, cityCode,
        nativeSessionId: api.gameState.getGameSessionId?.() ?? null, epoch: loadEpoch,
        demandReady: ready && settlementReady && !!tileOwnership && runtimeTileId() === cityCode && !tileSimulationHandoff.isPending(),
        tileBounds: [...(tile.nativeMapBounds ?? tile.bounds)], basemapRevision: definition.map.basemapRevision,
        sources: globalThis.SubwayBuilderOpenWorld?.getContext?.()?.sources ?? [],
      };
    },
    onChanged: context => {
      demandContext?.refresh();
      const crossKey = runtime.getCrossDemandKey();
      const changed = lastCrossDemandKey !== crossKey;
      lastCrossDemandKey = crossKey;
      runtime.invalidateCrossDemand();
      if (changed && ready) {
        const selectedWorld = runtime.world;
        void runtime.refreshCrossDemand().catch(error => {
          if (isCurrent() && runtime.world === selectedWorld && runtime.getCrossDemandKey() === crossKey) {
            console.warn(`${logLabel} cross demand refresh failed`, error);
          }
        });
        queueCommuteRefresh('extension-cross-demand-change', false);
      }
      if (context?.resolvedWorldId && runtime.world?.backgroundNativeFinance?.tileRevenueProfiles) {
        const profile = runtime.world.backgroundNativeFinance.tileRevenueProfiles[context.tileId];
        if (profile && (profile.demandRevisionKey ?? null) !== demandExtensions.cacheKeyFor(context.tileId)) {
          delete runtime.world.backgroundNativeFinance.tileRevenueProfiles[context.tileId];
          runtime.nativeRevenueCompilation = null;
          if (ready) queueCommuteRefresh('extension-demand-change', false);
        }
      }
    },
    onError: error => {
      console.error(`${logLabel} demand extension persistence failed`, error);
      api.ui?.showNotification?.(`Demand changes could not be saved: ${error.message}`, 'error', 'Open World');
    },
  });
  runtime.demandExtensions = demandExtensions;
  const demandRegistry = demandContextRegistry();
  demandContext = demandRegistry.register(definition.identity.manifestId, demandExtensions);
  diagnostics.demandExtensions = demandExtensions.snapshot;
  diagnostics.demandDayEvents = { version: demandRegistry.dayEventsVersion, latest: null };
  let startupModeSharePromise = null;
  let startupDemandSettlement = null;
  const simulationControlListeners = new Set();
  const demandForecast = createCompactDemandForecast({ cache: derivedDemandCache,
    context: () => runtime.compactForecastContext(), worldId: () => runtime.getWorldId(),
    getState: () => game.callbacks.getState(),
    post: posting => game.postBackgroundNativeFinanceNow(posting, { includeFinancialHistory: false }),
    onReplace: () => {
      const profile = demandForecast.profileForTile(currentCityCode());
      if (profile) { cachedSimulation.replaceForecast(profile);checkpointSavedDemandForecast(game.callbacks.getState(), runtime.getWorldId(), profile); }
    },
  });
  runtime.forecastAccounting = () => demandForecast.snapshot().owned;
  diagnostics.compactDemandForecast = demandForecast.snapshot;
  let startupTileForecast = null;
  const forecastForTile = tileId => demandForecast.profileForTile(tileId)
    ?? (startupTileForecast?.epoch === loadEpoch && startupTileForecast.worldId === runtime.getWorldId()
      && startupTileForecast.nativeSessionId === api.gameState.getGameSessionId?.()
      && startupTileForecast.tileId === tileId ? startupTileForecast.profile : null);
  let commuteRevision = 0;
  let startPromise = null;
  let startupTail = Promise.resolve();
  let gameLoadObserved = false;
  let loadedNativeSessionId = null;
  let loadedNativeCityCode = null;
  const observeNativeLoad = () => {
    gameLoadObserved = true;
    loadedNativeSessionId = api.gameState.getGameSessionId?.() ?? null;
    loadedNativeCityCode = currentCityCode();
  };
  const hasLoadedNativeSession = () => gameLoadObserved
    && loadedNativeSessionId === (api.gameState.getGameSessionId?.() ?? null)
    && loadedNativeCityCode === currentCityCode();
  let loadedSaveName = null;
  let requestedSessionReload = null;
  let sessionReloadPromise = null;
  const roadLabelSourceGuard = createNativeRoadLabelSourceGuard({
    isEnabled: () => isCurrent() && ownsCurrentCity(),
    onReport: report => { diagnostics.nativeRoadLabelSource = report; },
  });
  const ownsSession = owner => owner != null && session === owner && isCurrent();
  async function recalculateCrossModeShare(reason, day = null, force = false, owner = session, isValid = () => true) {
    const epoch = loadEpoch, tileId = currentCityCode();
    let revision, result;
    do {
      revision = commuteRevision;
      result = await runCrossModeShareGeneration(reason, day, force, owner, isValid);
    } while (revision !== commuteRevision && ownsSession(owner) && epoch === loadEpoch
      && currentCityCode() === tileId && isValid());
    return result;
  }
  async function runCrossModeShareGeneration(reason, day, force, owner, isValid) {
    const epoch = loadEpoch;
    const revision = commuteRevision;
    const nativeSessionId = api.gameState.getGameSessionId?.();
    const contextTileId = currentCityCode();
    const current = () => ownsSession(owner) && loadEpoch === epoch && commuteRevision === revision && isValid()
      && api.gameState.getGameSessionId?.() === nativeSessionId && currentCityCode() === contextTileId;
    if (!ready || !current()) return null;
    const loadedCity = currentCityCode();
    if (!registration.cities.includes(loadedCity) || runtime.getActiveTileId() !== loadedCity) return null;
    const startedAt = performance.now();
    try {
      const result = await runtime.recalculateCrossTileModeShare({ reason, day, force, isCurrent: current,
        onActiveNativeProfile: async profile => {
          if (!current() || demandForecast.snapshot().ready) return;
          // This profile has already consumed its normal place in World seat
          // allocation. Run its rates now without starting another routing job
          // or publishing the unfinished inactive/cross accounting streams.
          const routeLoads = await runFrameBudgeted(routeLoadStatisticsSteps(profile,
            { [contextTileId]: game.captureCrossTileNetworkProfile(contextTileId) }), { cancelled: () => !current() });
          if (!current()) return;
          const compact = compactRevenueProfile({ ...profile, ...(routeLoads ? { routeLoads } : {}) });
          startupTileForecast = { profile: compact, epoch, worldId: runtime.getWorldId(),
            nativeSessionId, tileId: contextTileId };
          checkpointSavedDemandForecast(game.callbacks.getState(), runtime.getWorldId(), compact);
          cachedSimulation.replaceForecast(compact);
          await restoreSavedSimulationChoice(owner, epoch, { deferAssignments: true });
          if (current()) recordAuthoritativeLoad({ phase: 'authoritative-load', segment: 'startup-active-forecast-ready',
            version: 'ultra-speed-active-forecast-v1', tileId: contextTileId, simulationReadyAt: Date.now() });
        },
        evaluateCrossModeShares: input => {
          if (!current()) throw new Error('Open World session ended before demand evaluation');
          return owner.crossModeShares.evaluate(input).then(result => {
            if (!current()) throw new Error('Open World session ended during demand evaluation');
            return result;
          });
        },
      });
      if (!current()) return null;
      if (result && !['pending', 'cancelled', 'error'].includes(result.status)
        && result.nativeFinanceProfile?.status !== 'pending') {
        const snapshot = await runtime.compactForecastSnapshot();
        if (!current()) return null;
        if (snapshot) await demandForecast.replace(snapshot, { isCurrent: current });
        if (!current()) return null;
      }
      diagnostics.latestCrossModeShare = { reason, milliseconds: performance.now() - startedAt, ...result };
      console.info(`${logLabel} cross-mode-share performance`, diagnostics.latestCrossModeShare);
      return result;
    } catch (error) {
      if (!ownsSession(owner)) return null;
      console.warn(`${logLabel} cross-city mode-share recalculation failed (${reason})`, error);
      diagnostics.latestCrossModeShare = { reason,
        status: error?.name === 'NativeDemandMemoryPressureError' ? 'pending' : 'error',
        errorName: error?.name ?? null, error: error?.message ?? String(error) };
      if (error?.name === 'NativeDemandMemoryPressureError') return diagnostics.latestCrossModeShare;
      return null;
    }
  }

  function scheduleSimulationPreparation(run) {
    if (typeof globalThis.requestIdleCallback === 'function') {
      globalThis.requestIdleCallback(run, { timeout: 1_000 });
    } else {
      globalThis.setTimeout(run, 0);
    }
  }

  function trackSimulationPreparation(promise) {
    startupModeSharePromise = promise;
    void promise.finally(() => {
      if (startupModeSharePromise === promise) startupModeSharePromise = null;
    });
    return promise;
  }

  function deferStartupModeShare(reason, day, owner = session) {
    const epoch = loadEpoch;
    startupDemandSettlement?.cancel();
    startupDemandSettlement = createStartupDemandSettlement({
      isCurrent: () => ownsSession(owner) && loadEpoch === epoch && ready,
      schedule: scheduleSimulationPreparation,
      admit: () => assertNativeDemandMemoryBudget(rendererMemory.sample('startup.demand.admission')),
      run: () => recalculateCrossModeShare(reason, day, false, owner),
      onChange: state => {
        const failure = state.status === 'failed' && diagnostics.latestCrossModeShare?.reason === reason
          ? diagnostics.latestCrossModeShare.error : null;
        diagnostics.startupDemandSettlement = { ...state, ...(failure ? { error: failure } : {}), reason, epoch };
        for (const listener of simulationControlListeners) listener(simulationControls.snapshot());
      },
      onError: error => console.warn(`${logLabel} deferred startup mode-share failed`, error),
      onReady: async () => {
        settlementReady = true;
        demandContext?.refresh();
        await restoreSavedSimulationChoice(owner, epoch);
        if (ownsSession(owner) && loadEpoch === epoch) recordAuthoritativeLoad({ phase: 'authoritative-load',
          segment: 'startup-simulation-ready', version: TILE_SIMULATION_HANDOFF_VERSION,
          reason, simulationReadyAt: Date.now() });
      },
    });
    return startupDemandSettlement.promise;
  }

  async function settleCrossTileCommutes(reason = 'hourly') {
    // Background native finance is independent of cross-city mode share. A
    // failed demand refresh must never stop inactive-tile revenue while the
    // canonical native topology continues charging its expenses.
    const owner = session;
    if (!ready || !ownsSession(owner)) return null;
    const loadedCity = currentCityCode();
    if (!registration.cities.includes(loadedCity) || runtime.getActiveTileId() !== loadedCity) return null;
    if (demandForecast.snapshot().owned) {
      const result = demandForecast.flush();
      return { status: 'forecast-settled', result };
    }
    try {
      const result = await runtime.settleCrossTileCommutes(reason);
      if (!ownsSession(owner)) return null;
      diagnostics.latestSettlement = { capturedAt: Date.now(), ...result };
      return result;
    } catch (error) {
      if (!ownsSession(owner)) return null;
      diagnostics.latestSettlement = { capturedAt: Date.now(), status: 'failed', reason, error: String(error?.message ?? error) };
      console.warn(`${logLabel} cross-city settlement failed (${reason})`, error);
      return null;
    }
  }

  // One classification/gate feeds both commute owners; cached ticks must not
  // widen this policy when construction or rendering replaces store arrays.
  const queueCommuteRefresh = (reason, networkChanged) => {
    if (!ready || !isCurrent() || !ownsCurrentCity()) return;
    commuteRevision++;
    if (networkChanged) { runtime.markDerivedNetworkDirty(reason); schematicContext?.refresh(true); demandContext?.refresh(); }
    revenueAccrual.invalidate();
    session?.modeShareInvalidation.markDirty(reason);
    cachedSimulation.invalidate();
  };
  const serviceChanged = (reason = 'route-service-change') => queueCommuteRefresh(reason, true);
  const scheduleChanged = () => serviceChanged('schedule-change');
  const fareChanged = () => queueCommuteRefresh('fare-change', false);
  // Native UI day numbers are one-based; cached ticks use elapsed-day indices.
  // Normalize both notifications to the actual clock for batch deduplication.
  const flushMidnightCommutes = () => session?.modeShareInvalidation.flushAtMidnight(
    Math.floor(game.callbacks.getState().timeConfig.elapsedSeconds / 86400),
  );
  const cachedSimulation = createCachedSimulation({
    game, api, getState: () => game.callbacks.getState(),
    workerSource: workerSources.nativeDemandEvaluator,
    prepareActiveDemand: activeDemandPreparation?.prepare,
    admitDemand: () => demandExtensions.admit(),
    postingWorkerSource: workerSources.hourlyFinance,
    managerProcessing,
    backgroundRecalculation: true,
    forecastProfile: forecastForTile,
    onFlush: demandForecast.flush,
    isReady: () => ready && isCurrent() && ownsCurrentCity(),
    onHour: () => settleCrossTileCommutes('cached-simulation'),
    onDay: async day => {
      const expected = demandRegistry.getContext();
      const refresh = flushMidnightCommutes();
      const publish = async () => {
        await refresh;
        diagnostics.demandDayEvents.latest = await demandContext.publishDayChange(day, expected);
        for (const listener of simulationControlListeners) listener(simulationControls.snapshot());
      };
      // Keep subscriber ordering and cancellation without making routing a tick barrier.
      if (session?.modeShareInvalidation.snapshot().running) {
        void publish().catch(error => console.warn(`${logLabel} background commute refresh failed`, error));
      } else await publish();
    },
    beforeGenerateSave: () => demandExtensions.beginNativeSave(),
    onSavePhase: (stage, details) => {
      if (stage === 'generate.start') activeDemandPreparation?.releaseIdle();
      rendererMemory.recordActivity(stage, details);
    },
  });
  diagnostics.cachedSimulation = cachedSimulation.snapshot;
  let routeStatisticsPanel = null, routePanelBindings = null;
  const currentRouteStatistics = () => {
    const world = demandForecast.routeLoadStatistics();
    if (world) return world;
    const active = cachedSimulation.routeLoadStatistics();
    return active ? { ...active, complete: false } : null;
  };
  diagnostics.inspectRouteUtilization = (routeId, period = {}) => {
    const statistics = currentRouteStatistics();
    const route = game.callbacks.getState().routes.find(route => route.id === routeId);
    return statistics && route ? { version: statistics.version, ...routeLoadStatisticsView(statistics, route,
      { periods: routePanelBindings?.getTimeOfDayRanges(key => key), ...period }) } : null;
  };
  const attachRouteStatistics = () => {
    if (!routePanelBindings || moduleDisposed || !isCurrent() || !ownsCurrentCity() || routeStatisticsPanel?.isAttached()) return;
    routeStatisticsPanel = attachUltraRoutePanel({ React: api.utils.React, bindings: routePanelBindings, simulation: cachedSimulation,
      getStatistics: currentRouteStatistics });
  };
  diagnostics.routeStatistics = () => ({ version: ULTRA_ROUTE_PANEL_VERSION,
    attached: routeStatisticsPanel?.isAttached() ?? false, ...routeStatisticsPanel?.snapshot(),
    rows: (demandForecast.routeLoadStatistics() ?? cachedSimulation.routeLoadStatistics())?.rows.length ?? 0 });
  void nativeRoutePanelBindings().then(bindings => {
    routePanelBindings = bindings; attachRouteStatistics();
  }).catch(error => { diagnostics.routeStatisticsError = String(error.message ?? error); });
  hookDisposers.push(() => routeStatisticsPanel?.dispose());
  hookDisposers.push(cachedSimulation.subscribe(() => {
    attachRouteStatistics();
    geographicContextController?.syncMovementDeckVisibilityGuard?.();
  }));
  const tileSimulationHandoff = createTileSimulationHandoff({
    simulation: cachedSimulation,
    allowBackground: () => demandForecast.snapshot().ready,
    schedule: scheduleSimulationPreparation,
    onChange: value => {
      diagnostics.tileSimulationHandoff = value;
      demandContext?.refresh();
      if (value?.status === 'ready') {
        settlementReady = true;
        demandContext?.refresh();
        recordAuthoritativeLoad({ phase: 'authoritative-load', segment: 'tile-simulation-ready', ...value });
        if (diagnostics.latest?.transitionId === value.transitionId && diagnostics.latest?.toTileId === value.toTileId) {
          diagnostics.latest.simulationReadyAt = value.simulationReadyAt;
          diagnostics.latest.simulationPreparationMilliseconds = value.simulationReadyAt - value.mapReadyAt;
          diagnostics.latest.totalSimulationMilliseconds = value.simulationReadyAt - value.startedAt;
        }
        rendererMemory.recordActivity('tile.handoff.simulation-ready', {
          tileId: value.toTileId, transitionId: value.transitionId,
          durationMs: value.simulationReadyAt - value.startedAt,
          preparationMs: value.simulationReadyAt - value.mapReadyAt,
        });
      } else if (value?.status === 'error') {
        api.ui?.showNotification?.(value.error, 'error', definition.identity.name);
      }
    },
  });
  diagnostics.retryTileSimulation = tileSimulationHandoff.retry;
  // Only the UI facade persists intent. Lifecycle teardown and temporary Tile
  // View holds continue to call the raw simulation without changing preferences.
  diagnostics.ultraSpeedRestoreVersion = 'ultra-speed-active-forecast-v1';
  const nativeHost = () => usesSimulationHost(game.callbacks.getState());
  const simulationControls = {
    snapshot() {
      const state = tileSimulationHandoff.mode.snapshot();
      if (nativeHost()) return { ...state, enabled: false, status: 'native-host' };
      const requested = modePreferences.snapshot().ultraHighSpeed;
      const startup = diagnostics.startupDemandSettlement;
      const managerProgress = managerProcessing.progress();
      const calculationProgress = { ...managerProgress, status: startup?.status,
        jobs: managerProgress.jobs.map(job => ({ ...job,
          tileName: tileCatalog.tiles.find(tile => (tile.gameCityCode ?? tile.id) === job.tileId)?.name })),
        preparing: ['queued', 'preparing', 'waiting-for-memory'].includes(startup?.status)
          || Boolean(state.backgroundCalculating || session?.modeShareInvalidation.snapshot().running),
        forecastOnly: state.forecastOnly,
        error: startup?.status === 'failed' ? startup.error : state.error };
      if (requested && !state.enabled && !tileSimulationHandoff.isPending() && startup?.status === 'failed') {
        return { ...state, enabled: requested, status: 'error', error: startup.error, calculationProgress };
      }
      return { ...state, enabled: requested,
        backgroundError: state.enabled && startup?.status === 'failed' ? startup.error : null,
        activeForecastOnly: Boolean(state.enabled && state.forecastOnly && !demandForecast.snapshot().ready),
        backgroundCalculating: Boolean(state.backgroundCalculating || (state.enabled && forecastForTile(currentCityCode())
          && (startup?.status === 'preparing' || session?.modeShareInvalidation.snapshot().running))),
        nativeFallback: !state.enabled && demandForecast.snapshot().owned,
        calculationProgress,
        status: requested && !state.enabled && !state.error && state.status !== 'error' ? 'restoring' : state.status };
    },
    subscribe(listener) {
      const notify = () => listener(simulationControls.snapshot());
      simulationControlListeners.add(listener);
      const unsubscribeMode = tileSimulationHandoff.mode.subscribe(notify);
      const unsubscribePreference = modePreferences.subscribe(notify);
      const unsubscribeProgress = managerProcessing.subscribe(notify);
      return () => { simulationControlListeners.delete(listener); unsubscribeMode(); unsubscribePreference(); unsubscribeProgress(); };
    },
    async setEnabled(value) {
      if (value && nativeHost()) return simulationControls.snapshot();
      modePreferences.setUltraHighSpeed(value);
      if (value && !ready) return simulationControls.snapshot();
      if (value && startupDemandSettlement?.snapshot().status === 'failed' && !tileSimulationHandoff.isPending()) {
        await trackSimulationPreparation(deferStartupModeShare('ultra-speed-retry', api.gameState.getCurrentDay?.() ?? null));
      } else if (value && !settlementReady && !tileSimulationHandoff.isPending()) {
        // Before the ordered World pass reaches this tile, record intent and
        // leave native ticks in charge. Its completed active profile enables
        // Ultra without allowing a UI click to overtake other seat allocations.
        if (forecastForTile(currentCityCode())) await cachedSimulation.setEnabled(true, { deferAssignments: true });
      } else await tileSimulationHandoff.mode.setEnabled(value);
      return simulationControls.snapshot();
    },
  };
  async function restoreSavedSimulationChoice(owner, epoch, { deferAssignments = false } = {}) {
    if (!ownsSession(owner) || loadEpoch !== epoch || !ready || tileSimulationHandoff.isPending()
      || nativeHost() || !modePreferences.snapshot().ultraHighSpeed) return;
    await cachedSimulation.setEnabled(true, { deferAssignments });
  }
  diagnostics.modePreferences = modePreferences.snapshot;
  if (activeDemandPreparation) tilePackages.prepareActiveNativeDemand = args => {
    const profile = cachedSimulation.preparedNativeProfile(args.tileId);
    return profile ? { profile, status: 'cached', diskCache: 'live-profile' }
      : activeDemandPreparation.prepare(args);
  };
  const prototypeSaveWriter = createPrototypeSaveController({
    managerProcessing,
    initialEnabled: modePreferences.snapshot().experimentalAutosaves,
    onEnabledChange: modePreferences.setExperimentalAutosaves,
    getState: () => game.callbacks.getState(),
    isReady: () => ready && isCurrent() && ownsCurrentCity(),
    isBusy: () => prototypeSaveBusyReason({ nativeWorkers: nativeCommuteWorkers?.snapshot?.(), simulation: cachedSimulation.snapshot() }),
    onActivity: (stage, details) => {
      rendererMemory.recordActivity(stage, details);
      if (stage === 'tile-save.error' || stage === 'tile-save.cancelled')
        api.ui?.showNotification?.(details.error, stage === 'tile-save.error' ? 'error' : 'info', 'Autosave');
    },
  });
  diagnostics.prototypeSaveWriter = prototypeSaveWriter;
  const stationNames = createStationNameRepair({ game,
    managerNaming: createManagerStationNaming({ processing: managerProcessing, tileCatalog }),
    isReady: () => ready && isCurrent() && ownsCurrentCity() && !tileSimulationHandoff.isPending()
      && prototypeSaveWriter.snapshot().status !== 'saving',
    getContextKey: () => loadEpoch,
  });
  diagnostics.stationNames = stationNames;
  // The experimental writer is a native part of the mod: connect without the
  // manual per-session pairing step. The standalone prototype port comes first
  // so the happy path is a single silent success; the world's tile server
  // stays as a fallback for a future official writer. Game-origin requests
  // carry no per-boot token, so server restarts cannot strand the toggle.
  // Probe once here; the Map rendering panel re-probes whenever it opens
  // while unconfigured. No retry timer: failed loopback probes log console
  // errors. A remembered choice remains armed while the writer is unavailable;
  // save attempts report that failure instead of silently changing transport.
  const saveWriterOrigins = [...new Set(
    [8800, definition.runtime.tileServerPort].filter(Boolean).map(port => `http://127.0.0.1:${port}`))];
  void prototypeSaveWriter.configureAutomatic({ origins: saveWriterOrigins }).catch(() => {});
  function ensureSession() {
    if (session) return session;
    const routePaths = createOpenWorldRoutePaths({
      tilePackages, tileCatalog, runtime,
      nativePopPrefixes: definition.demand.nativePopPrefixes,
      crossPopPrefixes: definition.demand.crossPopPrefixes,
      getNativeDemand: () => api.gameState.getDemandData?.()
        ?? globalThis.__subwayBuilder_storeCallbacks__?.getState?.()?.demandData ?? null,
      workerSource: workerSources.roadRoute ?? null,
      storedRouteLoader: artifacts.routeGeometry ? storedRouteLoader({
        baseUrl: globalThis[definition.runtime.tileBaseGlobal] ?? `http://127.0.0.1:${definition.runtime.tileServerPort}`,
        crossTileId: artifacts.routeGeometry.crossTileId,
        revision: artifacts.routeGeometry.revision,
      }) : null,
    });
    const uninstallRoutePathFetch = installDrivingRoutePathFetch(globalThis, {
      owns: routePaths.owns,
      resolve: async (city, popId) => (await routePaths.resolve(city, popId))?.coordinates ?? null,
    });
    const modeShareInvalidation = createDailyModeShareInvalidation({
      recalculate: (reason, day) => recalculateCrossModeShare(reason, day, false, owner),
      refreshActiveTile: day => ownsSession(owner) ? cachedSimulation.refreshAtMidnight(day) : { status: 'disabled', day },
    });
    diagnostics.midnightCommuteRefresh = modeShareInvalidation.snapshot;
    const crossModeShares = createCrossModeShareEvaluator({ workerSource: workerSources.crossModeShare ?? null, managerProcessing });
    diagnostics.crossModeShareWorker = crossModeShares.diagnostics;
    const disposeObserver = game.observeSharedTransitChanges(({ reason }) => {
      if (reason === 'route-service-change') serviceChanged(reason);
      else if (reason === 'fare-policy-change') fareChanged();
    });
    let disposed = false;
    const owner = {
      generation, routePaths, modeShareInvalidation, crossModeShares,
      dispose() {
        if (disposed) return;
        disposed = true;
        modeShareInvalidation.cancel();
        crossModeShares.dispose();
        disposeObserver();
        crossDemandController?.dispose?.();
        projectionOverlayController?.dispose?.();
        geographicContextController?.dispose?.();
        crossDemandController = projectionOverlayController = geographicContextController = null;
        routePaths.dispose();
        uninstallRoutePathFetch();
        if (session === owner) session = null;
        if (globalThis[routePathRuntimeKey] === owner) delete globalThis[routePathRuntimeKey];
      },
    };
    session = owner;
    globalThis[routePathRuntimeKey] = owner;
    globalThis[`__${globalStem}RoutePathDiagnostics__`] = routePaths.diagnostics;
    return owner;
  }

  async function persistPerformance(sample) {
    diagnostics.latest = sample;
    diagnostics.transitions.push(sample);
    if (diagnostics.transitions.length > 50) diagnostics.transitions.splice(0, diagnostics.transitions.length - 50);
    try { await storage?.set?.(DIAGNOSTICS_KEY, diagnostics.transitions); } catch (error) {
      console.warn(`${logLabel} could not persist transition diagnostics`, error);
    }
  }

  function ensurePanel() {
    if (!started || !isCurrent()) return;
    // Tile selection now happens directly on the world grid. Explicitly
    // remove the legacy top-bar panel so hot reloads do not retain it.
    api.ui?.unregisterComponent?.('top-bar', 'ny-state-seven-tile-switcher');
    if (!renderDistanceToolbarRegistered && geographicContextController) {
      renderDistanceToolbarRegistered = Boolean(registerRenderDistanceToolbar({
        api,
        controller: geographicContextController,
        simulation: simulationControls,
        saveWriter: prototypeSaveWriter,
        stationNames,
        panelId: `${namespace}-render-distance`,
      }));
    }
    crossDemandController?.ensurePanel?.();
  }

  function recordWorldIdentity(identity, { saveName = null, cityCode = null } = {}) {
    if (!identity?.worldId) return null;
    const observed = {
      worldId: identity.worldId,
      nativeSessionId: identity.nativeSessionId ?? api.gameState.getGameSessionId?.() ?? null,
      saveName,
      cityCode: cityCode ?? currentCityCode(),
    };
    diagnostics.currentWorld = observed;
    return observed;
  }

  function runtimeTileId() {
    try { return runtime.getActiveTileId(); } catch { return null; }
  }

  async function switchFromWorldGrid(tileId, owner) {
    const tile = tileById.get(tileId);
    if (!tile) throw new Error(`Unknown ${definition.identity.name} Tile View: ${tileId}`);
    // UI readiness precedes deferred startup demand. Do not enqueue a save
    // transition behind that work or allow a retained grid to navigate while
    // its session is loading, ending, or completing another tile transition.
    if (!isCurrent() || !ready || !ownsSession(owner) || !ownsCurrentCity()
      || startupModeSharePromise || sessionReloadPromise || navigation.pending() || tileSimulationHandoff.isPending()) {
      diagnostics.latestGridNavigation = { status: 'initializing', tileId, guard: 'startup-navigation-v1' };
      api.ui?.showNotification?.('Open World is still initializing. Please try again when loading finishes.', 'info', 'Open World');
      return diagnostics.latestGridNavigation;
    }
    if (runtimeTileId() === tileId) return { status: 'already-active', tileId };
    if (gridTileSwitchingId) return { status: 'already-switching', tileId: gridTileSwitchingId };
    const fromTileId = runtimeTileId();
    const sourceSessionId = api.gameState.getGameSessionId?.();
    const epoch = loadEpoch;
    gridTileSwitchingId = tileId;
    try {
      api.ui?.showNotification?.(`Switching to ${tile.name}…`, 'info', 'Open World');
      diagnostics.latestGridNavigation = { status: 'switching', tileId,
        version: TILE_SWITCH_PRESENTATION_VERSION, notificationRequestedAt: Date.now() };
      await yieldBrowserPaint();
      // The player can load/end a session while the notification is painting.
      if (!isCurrent() || !ready || !ownsSession(owner) || !ownsCurrentCity()) {
        return { status: 'cancelled', tileId };
      }
      diagnostics.latestGridNavigation.preparationStartedAt = Date.now();
      // The lean navigation snapshot copies live trains without generateSave's
      // cached-time rebase. Finish settlement/rebasing before capturing it;
      // onGameEnd runs after capture and cannot repair the retained handoff.
      const began = await tileSimulationHandoff.begin({
        fromTileId, toTileId: tileId, nativeSessionId: sourceSessionId,
        sourcePaused: game.callbacks.getState().timeConfig.paused,
        // Native city initialization temporarily changes the session UUID. The
        // explicit navigation token owns that interval until restore finishes.
        isCurrent: () => ownsSession(owner) && loadEpoch === epoch
          && [fromTileId, tileId].includes(currentCityCode())
          && (!navigation.pending() || tileSimulationHandoff.matches(navigation.pending())),
      });
      if (!began) return { status: 'cancelled', tileId };
      const handoffStartedAt = tileSimulationHandoff.snapshot().startedAt;
      const isStageCurrent = () => ownsSession(owner) && loadEpoch === epoch
        && api.gameState.getGameSessionId?.() === sourceSessionId && currentCityCode() === fromTileId
        && tileSimulationHandoff.isPending() && tileSimulationHandoff.snapshot()?.startedAt === handoffStartedAt;
      const transition = await runtime.stageNavigationTransition(tileId, { isCurrent: isStageCurrent });
      if (!isStageCurrent()) {
        runtime.abandonStagedTransition({ transitionId: transition?.transitionId });
        if (tileSimulationHandoff.snapshot()?.startedAt === handoffStartedAt) await tileSimulationHandoff.cancel();
        return { status: 'cancelled', tileId };
      }
      tileSimulationHandoff.bind(transition);
      const retirement = game.prepareTileRenderingRetirement(tileId, {
        onReport: report => { diagnostics.tileRenderingRetirement = report; },
      });
      try {
        await navigation.navigateTo(transition, { beforeNavigate: () => retirement.retireBeforeNavigation() });
      } catch (error) {
        retirement.cancel();
        throw error;
      }
      return transition;
    } catch (error) {
      const pending = navigation.pending();
      if (tileSimulationHandoff.matches(pending)) navigation.complete(pending);
      runtime.abandonStagedTransition({ transitionId: tileSimulationHandoff.snapshot()?.transitionId });
      game.cancelNativeTileHandoff();
      const sourceCurrent = ownsSession(owner) && loadEpoch === epoch && currentCityCode() === fromTileId
        && api.gameState.getGameSessionId?.() === sourceSessionId;
      if (sourceCurrent) {
        ready = true;
        schematicContext?.refresh();
        settlementReady = true;
        demandContext?.refresh();
      }
      await tileSimulationHandoff.cancel({ restore: sourceCurrent });
      api.ui?.showNotification?.(`Tile switch failed: ${error.message}`, 'error', 'Open World');
      throw error;
    } finally {
      gridTileSwitchingId = null;
    }
  }

  async function resolveWorldIdentity(nativeSessionId, pendingWorldId, loadTraceId) {
    const identityHints = game.readWorldIdentityHints();
    recordAuthoritativeLoad({
      phase: 'authoritative-load',
      loadTraceId,
      segment: 'identity-hints-read',
      requestedNativeSessionId: nativeSessionId,
      pendingWorldId: pendingWorldId ?? null,
      identityHints,
    });
    return identities.resolve(nativeSessionId, pendingWorldId, {
      ...identityHints,
      // The durable canonical world is a recovery target, never the default
      // for an ordinary new-game/session lookup.
      allowCanonicalFallback: false,
    });
  }

  async function stampWorldIdentity(worldId, loadTraceId) {
    const changed = await game.stampAuthoritativeWorldIdentity(worldId);
    recordAuthoritativeLoad({
      phase: 'authoritative-load',
      loadTraceId,
      segment: 'authoritative-identity-stamped',
      worldId,
      changed,
      identityHints: game.readWorldIdentityHints(),
    });
  }

  function reloadLoadedSession(tileId, reason, saveName = loadedSaveName, force = false) {
    const owner = session;
    if (!ownsSession(owner)) return Promise.resolve(null);
    loadTrace('reload.requested', {
      tileId,
      reason,
      saveName,
      force,
      started,
      ready,
      runtimeTileId: runtimeTileId(),
    });
    requestedSessionReload = { tileId, reason, saveName, force };
    if (sessionReloadPromise) return sessionReloadPromise;
    const pendingReload = (async () => {
      while (ownsSession(owner) && requestedSessionReload) {
        const request = requestedSessionReload;
        requestedSessionReload = null;
        // The lifecycle event/request is authoritative. The public city
        // accessor can still report the source tile during route navigation.
        const loadedTileId = request.tileId;
        const currentSaveName = api.gameState.getSaveName?.() ?? request.saveName ?? null;
        loadTrace('reload.executing', {
          request,
          loadedTileId,
          currentSaveName,
          started,
          ready,
        });
        if (!request.force && ready && runtimeTileId() === loadedTileId) {
          ensurePanel();
          continue;
        }
        ready = false;
        schematicContext?.refresh();
        settlementReady = false;
        demandContext?.refresh();
        const nativeSessionId = api.gameState.getGameSessionId();
        const loadTraceId = createAuthoritativeLoadTraceId(
          request.reason ?? 'session-reload',
          loadedTileId,
          nativeSessionId,
        );
        recordAuthoritativeLoad({
          phase: 'authoritative-load',
          loadTraceId,
          segment: 'lifecycle-reload-start',
          loadedTileId,
          saveName: currentSaveName,
          nativeSessionId,
          request,
        });
        try {
          const identity = await resolveWorldIdentity(nativeSessionId, null, loadTraceId);
          if (!ownsSession(owner)) return;
          recordAuthoritativeLoad({
            phase: 'authoritative-load',
            loadTraceId,
            segment: 'identity-resolved',
            loadedTileId,
            saveName: currentSaveName,
            requestedNativeSessionId: nativeSessionId,
            identity,
          });
          await runtime.reloadFromSave(identity.worldId, loadedTileId, currentSaveName, {
            nativeSessionId: identity.nativeSessionId,
            nativeTileId: loadedTileId,
            nativeAuthoritativeLoad: true,
            loadTraceId,
          });
          if (!ownsSession(owner)) return;
          await stampWorldIdentity(identity.worldId, loadTraceId);
          if (!ownsSession(owner)) return;
          recordWorldIdentity(identity, { saveName: currentSaveName, cityCode: loadedTileId });
          if (!ownsSession(owner)) return;
          recordAuthoritativeLoad({
            phase: 'authoritative-load',
            loadTraceId,
            segment: 'lifecycle-reload-complete',
            identity,
            runtimeView: runtime.diagnosticView(),
          });
          loadedSaveName = currentSaveName;
          ready = true;
          schematicContext?.refresh();
          const epoch = loadEpoch;
          await demandForecast.restore();
          if (!ownsSession(owner) || loadEpoch !== epoch) continue;
          if (demandForecast.snapshot().ready) {
            settlementReady = true;
            await restoreSavedSimulationChoice(owner, epoch, { deferAssignments: true });
          }
          trackSimulationPreparation(deferStartupModeShare(request.reason, api.gameState.getCurrentDay?.() ?? null, owner));
          if (!ownsSession(owner) || loadEpoch !== epoch) continue;
          ensurePanel();
        } catch (error) {
          if (!ownsSession(owner)) return;
          ready = false;
          schematicContext?.refresh();
          settlementReady = false;
          demandContext?.refresh();
          recordAuthoritativeLoad({
            phase: 'authoritative-load',
            loadTraceId,
            segment: 'lifecycle-reload-failed',
            error: error?.stack ?? error?.message ?? String(error),
          });
          console.error(`${logLabel} save checkpoint load failed`, error);
          api.ui?.showNotification?.(`${definition.identity.name} save load failed: ${error.message}`, 'error');
        }
      }
    })().finally(() => { if (sessionReloadPromise === pendingReload) sessionReloadPromise = null; });
    sessionReloadPromise = pendingReload;
    return pendingReload;
  }

  async function start(
    loadedCityCode,
    saveName = loadedSaveName,
    { replaceWorld = false, hotReload = false } = {},
  ) {
    loadTrace('startup.requested', {
      loadedCityCode,
      saveName,
      current: isCurrent(),
      started,
      ready,
      hasStartPromise: Boolean(startPromise),
      pendingNavigation: navigation.pending() ?? null,
      replaceWorld,
      hotReload,
    });
    if (!isCurrent() || !registration.cities.includes(loadedCityCode)) return;
    if (startPromise) return startPromise;
    const startingSession = ensureSession();
    const previousStartup = startupTail;
    const startedAt = Date.now();
    let loadTraceId = null;
    let stageStartedAt = startedAt;
    const stages = {};
    const finishStage = (name) => {
      const finishedAt = Date.now();
      stages[name] = Math.max(0, finishedAt - stageStartedAt);
      stageStartedAt = finishedAt;
    };
    const pendingStart = (async () => {
      started = true;
      settlementReady = false;
      demandContext?.refresh();
      try {
        // A previous boot cannot be interrupted midway through native adoption.
        // Let it leave its await before a replacement startup touches this runtime.
        await previousStartup;
        if (!ownsSession(startingSession)) return;
        await runtime.serial;
        if (!ownsSession(startingSession)) return;
        const pending = navigation.pendingFor(loadedCityCode);
        rememberNavigationCamera(pending);
        const nativeSessionId = api.gameState.getGameSessionId();
        loadTraceId = createAuthoritativeLoadTraceId('startup', loadedCityCode, nativeSessionId);
        recordAuthoritativeLoad({
          phase: 'authoritative-load',
          loadTraceId,
          segment: 'lifecycle-start',
          loadedCityCode,
          saveName,
          nativeSessionId,
          pending: pending ?? null,
          hotReload,
        });
        let identity = await resolveWorldIdentity(nativeSessionId, pending?.worldId, loadTraceId);
        if (!ownsSession(startingSession)) return;
        recordAuthoritativeLoad({
          phase: 'authoritative-load',
          loadTraceId,
          segment: 'identity-resolved',
          requestedNativeSessionId: nativeSessionId,
          pendingWorldId: pending?.worldId ?? null,
          identity,
        });
        finishStage('identityResolution');
        const loadOptions = {
          loadTraceId,
          ...worldIdentityLoadOptions(identity, {
            pending: Boolean(pending),
            saveName,
            nativeTileId: loadedCityCode,
          }),
          nativeAuthoritativeLoad: !pending && typeof saveName === 'string' && Boolean(saveName),
        };
        await ensureOwnership();
        if (!ownsSession(startingSession)) return;
        // Game end retires the session while retaining this runtime object.
        // boot() is idempotent, so a subsequent selected save must explicitly
        // replace the retained World, even when its native city is unchanged.
        if (replaceWorld || runtime.getWorldId() != null) {
          await runtime.reloadFromSave(
            identity.worldId,
            loadedCityCode,
            saveName,
            loadOptions,
          );
        } else {
          await runtime.boot(identity.worldId, loadedCityCode, loadOptions);
        }
        if (!ownsSession(startingSession)) return;
        const confirmedIdentity = await resolveWorldIdentity(
          nativeSessionId,
          pending?.worldId,
          loadTraceId,
        );
        if (!ownsSession(startingSession)) return;
        recordAuthoritativeLoad({
          phase: 'authoritative-load',
          loadTraceId,
          segment: 'identity-confirmed-after-boot',
          initialIdentity: identity,
          confirmedIdentity,
        });
        if (confirmedIdentity.worldId !== identity.worldId) {
          identity = confirmedIdentity;
          recordAuthoritativeLoad({
            phase: 'authoritative-load',
            loadTraceId,
            segment: 'identity-race-reload-start',
            identity,
          });
          await runtime.reloadFromSave(identity.worldId, loadedCityCode, saveName, {
            nativeSessionId: identity.nativeSessionId,
            nativeTileId: loadedCityCode,
            nativeAuthoritativeLoad: !pending && typeof saveName === 'string' && Boolean(saveName),
            loadTraceId,
          });
          if (!ownsSession(startingSession)) return;
        }
        await stampWorldIdentity(identity.worldId, loadTraceId);
        if (!ownsSession(startingSession)) return;
        recordWorldIdentity(identity, { saveName, cityCode: loadedCityCode });
        recordAuthoritativeLoad({
          phase: 'authoritative-load',
          loadTraceId,
          segment: 'runtime-ready-for-ui',
          identity,
          runtimeView: runtime.diagnosticView(),
        });
        finishStage('runtimeBoot');
        if (!ownsSession(startingSession)) return;
        ready = true;
        schematicContext?.refresh();
        settlementReady = false;
        demandContext?.refresh();
        if (!ownsSession(startingSession)) return;
        geographicContextController = registerGeographicContextOverlay({
          runtime,
          tileCatalog,
          onTileSelect: tileId => switchFromWorldGrid(tileId, startingSession),
          nativeParkSourceLayer: definition.map.nativeParkSourceLayer,
          worldVegetationLoader,
          worldContextTilesUrl: definition.map.worldContextTileId
            ? tileUrl({ tileId: definition.map.worldContextTileId }, tileBase)
            : null,
        });
        crossDemandController = registerCrossDemandViewer({
          api,
          runtime,
          tilePackages,
          tileCatalog,
          routePaths: startingSession.routePaths,
          rendererVirtualization: geographicContextController,
        });
        projectionOverlayController = runtime.fullNativeNetworkEnabled
          ? null : registerNetworkProjectionOverlay({ api, runtime });
        await reconcileLiveMap('startup');
        if (!ownsSession(startingSession)) return;
        if (pending) navigation.complete(pending);
        diagnostics.startupMapRefresh = refreshCityScopedMapArtifacts({
          map: latestMap,
          controller: geographicContextController,
        });
        ensurePanel();
        finishStage('uiSetup');
        const mapReadyAt = Date.now();
        recordAuthoritativeLoad({ phase: 'authoritative-load', loadTraceId,
          segment: 'startup-map-ready', version: TILE_SIMULATION_HANDOFF_VERSION, mapReadyAt });
        await demandForecast.restore();
        if (!ownsSession(startingSession)) return;
        if (demandForecast.snapshot().ready) {
          settlementReady = true;
          await restoreSavedSimulationChoice(startingSession, loadEpoch, { deferAssignments: true });
          recordAuthoritativeLoad({ phase: 'authoritative-load', segment: 'startup-forecast-ready',
            version: demandForecast.snapshot().version, simulationReadyAt: Date.now() });
        } else {
          const source = game.callbacks.getState(), epoch = loadEpoch, sessionId = source.gameSessionId;
          const current = () => ownsSession(startingSession) && epoch === loadEpoch && source.gameSessionId === sessionId
            && game.callbacks.getState().gameSessionId === sessionId && currentCityCode() === loadedCityCode
            && game.callbacks.getState().demandData?.popsMap === source.demandData?.popsMap;
          const savedForecast = await bootstrapSavedDemandForecast(source, runtime.getWorldId(), { isCurrent: current });
          if (savedForecast && current()) {
            startupTileForecast = { profile: savedForecast.profile, epoch, worldId: runtime.getWorldId(),
              nativeSessionId: sessionId, tileId: loadedCityCode };
            diagnostics.savedDemandForecast = { source: savedForecast.source, knownDirections: savedForecast.knownDirections,
              version: 'native-save-demand-forecast-v1', dailyRevenue: savedForecast.profile.dailyRevenue,
              attributedDailyRevenue: savedForecast.profile.hourly.reduce((n, h) => n + Object.values(h.revenueByRoute).reduce((a, v) => a + v, 0), 0) };
            await restoreSavedSimulationChoice(startingSession, epoch, { deferAssignments: true });
            recordAuthoritativeLoad({ phase: 'authoritative-load', segment: 'startup-saved-demand-forecast-ready',
              version: 'native-save-demand-forecast-v1', simulationReadyAt: Date.now() });
          }
        }
        trackSimulationPreparation(deferStartupModeShare('startup', api.gameState.getCurrentDay?.() ?? null, startingSession));
        diagnostics.startup = {
          tileId: loadedCityCode,
          mapReadyAt,
          milliseconds: Date.now() - startedAt,
          heapBytes: heapBytes(),
          stages,
          runtimeMilliseconds: diagnostics.startupRuntime?.milliseconds ?? stages.runtimeBoot,
          runtimeStages: diagnostics.startupRuntime?.stages ?? null,
        };
        console.info(`${logLabel} ready`, diagnostics.startup);
      } catch (error) {
        if (!ownsSession(startingSession)) return;
        started = false;
        ready = false;
        schematicContext?.refresh();
        settlementReady = false;
        demandContext?.refresh();
        if (startPromise === pendingStart) startPromise = null;
        recordAuthoritativeLoad({
          phase: 'authoritative-load',
          loadTraceId,
          segment: 'lifecycle-start-failed',
          error: error?.stack ?? error?.message ?? String(error),
        });
        console.error(`${logLabel} startup failed`, error);
        api.ui?.showNotification?.(`${definition.identity.name} startup failed: ${error.message}`, 'error');
      }
    })();
    startPromise = pendingStart;
    startupTail = pendingStart;
    return pendingStart;
  }

  async function handleGameLoaded(saveName) {
    const bootstrapLoad = !ready;
    loadTrace('hook.game-loaded', {
      saveName,
      current: isCurrent(),
      started,
      ready,
      cityCode: currentCityCode(),
      nativeSessionId: api.gameState.getGameSessionId?.() ?? null,
      pendingNavigation: navigation.pending() ?? null,
    });
    if (!isCurrent()) {
      loadTrace('hook.game-loaded.ignored', { reason: 'stale-generation', saveName });
      return;
    }
    let pending = navigation.pending();
    const invalidHandoff = pending && game.nativeTileHandoffStatus()?.state === 'invalid';
    if (invalidHandoff) {
      // A pending router token does not authorize a different manual Save.
      // The observer classifies the actual loadSave payload before its native
      // lifecycle callback, including callbacks made inside loadSave itself.
      navigation.complete(pending);
      runtime.abandonStagedTransition({ transitionId: pending.transitionId });
      game.cancelNativeTileHandoff();
      pending = null;
      currentCityCode(readLiveSubwayBuilderCityCode({ api }));
    }
    const loadedCityCode = currentCityCode();
    const nativeSessionId = api.gameState.getGameSessionId();
    const loadKind = invalidHandoff ? 'save-load' : nativeSaveLifecycle.classifyLoad(saveName, {
      nativeSessionId,
      pendingNavigation: Boolean(pending),
    });
    loadTrace('hook.game-loaded.classified', {
      saveName,
      loadKind,
      loadedCityCode,
      nativeSessionId,
      pendingNavigation: pending ?? null,
      started,
      ready,
    });
    if (loadKind === 'save-echo' || loadKind === 'internal-runtime') {
      // During an in-game mod reload this is often the only late-fired native
      // lifecycle callback received by the new generation. It must not reload
      // the native save, but it does prove that the current Zustand state is
      // fully loaded and is therefore safe to adopt. Without this cold-start
      // route, gameLoadObserved remains false, onMapReady waits forever, and
      // inactive-tile demand/revenue profiles are never rebuilt.
      if (!started && registration.cities.includes(loadedCityCode)) {
        observeNativeLoad();
        loadedSaveName = null;
        loadTrace('hook.game-loaded.route', {
          route: 'hot-reload-startup',
          loadKind,
          loadedCityCode,
          loadedSaveName,
        });
        return start(loadedCityCode, null, { hotReload: true });
      }
      loadTrace('hook.game-loaded.ignored', {
        reason: loadKind === 'internal-runtime'
          ? 'tracked-internal-native-operation'
          : 'correlated-save-echo',
        saveName,
      });
      return;
    }
    if (loadKind !== 'tile-navigation') {
      loadEpoch++;
      startupDemandSettlement?.cancel();
      runtime.abandonStagedTransition({ transitionId: tileSimulationHandoff.snapshot()?.transitionId });
      await tileSimulationHandoff.cancel();
      await cachedSimulation.setEnabled(false, { hydrateNative: false });
      game.cancelNativeTileHandoff();
    }
    // Do not let onMapReady boot against the previous native Zustand state.
    nativeReloadRecovery.resetForLoad?.({ bootstrap: bootstrapLoad });
    // New-game creation resets gameSessionId during the native load; this hook
    // is the first lifecycle point at which that new identity is authoritative.
    observeNativeLoad();
    loadedSaveName = typeof saveName === 'string' && saveName ? saveName : null;
    if (!registration.cities.includes(loadedCityCode)) return;
    if (!started) {
      loadTrace('hook.game-loaded.route', { route: 'startup', loadKind, loadedCityCode, loadedSaveName });
      return start(loadedCityCode, loadedSaveName);
    }
    if ((!ready && !invalidHandoff) || loadKind === 'tile-navigation') {
      loadTrace('hook.game-loaded.ignored', {
        reason: !ready ? 'runtime-not-ready' : 'tile-navigation-owned-by-city-load',
        loadKind,
      });
      return;
    }
    loadTrace('hook.game-loaded.route', { route: 'save-load-reload', loadedCityCode, loadedSaveName });
    return reloadLoadedSession(loadedCityCode, 'save-load', loadedSaveName, true);
  }

  async function handleGameInitialized() {
    if (!isCurrent() || !ownsCurrentCity()) return;
    // New games call loadInitialData(), which creates a new native
    // gameSessionId, then emit onGameInit rather than onGameLoaded.
    observeNativeLoad();
    loadedSaveName = null;
    const loadedCityCode = currentCityCode();
    if (!registration.cities.includes(loadedCityCode)) return;
    const pending = navigation.pendingFor(loadedCityCode);
    if (pending) {
      // Subway Builder emits onGameInit while its router initializes a new
      // native city store for a Tile View change. The navigation token is the
      // authoritative distinction from a genuinely new World: keep the live
      // runtime (and its transient native handoff) for onCityLoad to restore.
      loadTrace('hook.game-init.route', {
        route: 'tile-navigation',
        loadedCityCode,
        pendingNavigation: pending,
      });
      return;
    }
    loadEpoch++;
    startupDemandSettlement?.cancel();
    runtime.abandonStagedTransition({ transitionId: tileSimulationHandoff.snapshot()?.transitionId });
    await tileSimulationHandoff.cancel();
    await cachedSimulation.setEnabled(false, { hydrateNative: false });
    game.cancelNativeTileHandoff();
    const nativeSessionId = api.gameState.getGameSessionId?.() ?? null;
    if (!nativeSessionId) throw new Error('The new game did not provide a native session ID');
    const initializingSession = ensureSession();
    // onGameInit is the one authoritative new-world signal. Claim the new
    // native UUID explicitly so a stale marker left in renderer memory can
    // never attach this game to the previous world.
    await identities.bind(nativeSessionId, nativeSessionId, { force: true });
    if (!ownsSession(initializingSession)) return;
    const identity = {
      nativeSessionId,
      worldId: nativeSessionId,
      aliased: false,
      source: 'new-game',
    };
    await stampWorldIdentity(
      identity.worldId,
      createAuthoritativeLoadTraceId('new-game', loadedCityCode, nativeSessionId),
    );
    if (!ownsSession(initializingSession)) return;
    recordWorldIdentity(identity, { cityCode: loadedCityCode });
    if (!started) return start(loadedCityCode, null, { replaceWorld: true });
    if (!ready) return;
    ensurePanel();
  }

  async function handleGameSaved(saveName) {
    if (!ownsCurrentCity()) return;
    loadTrace('hook.game-saved', {
      saveName,
      current: isCurrent(),
      started,
      ready,
      settlementReady,
      cityCode: currentCityCode(),
      nativeSessionId: api.gameState.getGameSessionId?.() ?? null,
    });
    if (!isCurrent() || typeof saveName !== 'string' || !saveName) {
      loadTrace('hook.game-saved.ignored', {
        saveName,
        reason: !isCurrent() ? 'stale-generation' : 'invalid-save-name',
      });
      return;
    }
    const nativeSessionId = api.gameState.getGameSessionId?.() ?? null;
    const saveKind = nativeSaveLifecycle.classifySave(saveName, { nativeSessionId });
    if (saveKind === 'internal-runtime') {
      loadTrace('hook.game-saved.ignored', {
        reason: saveKind,
        saveName,
        nativeSessionId,
      });
      return;
    }
    // Native saves own their complete topology and financial history. This
    // hook is diagnostic only; it performs no mod persistence or native load.
    const sample = {
      capturedAt: Date.now(),
      saveName,
      status: 'observed',
      tileId: currentCityCode(),
      nativeSessionId,
      ready,
    };
    diagnostics.latestAutosave = sample;
    diagnostics.autosaves.push(sample);
    if (diagnostics.autosaves.length > 50) diagnostics.autosaves.splice(0, diagnostics.autosaves.length - 50);
    loadTrace('hook.game-saved.observed', sample);
    let worldId = null;
    try { worldId = runtime.getWorldId(); } catch {}
    recordWorldIdentity({ nativeSessionId: sample.nativeSessionId, worldId }, {
      saveName,
      cityCode: sample.tileId,
    });
    loadTrace('hook.game-saved.native-authority-observed', {
      saveName,
      nativeSessionId: sample.nativeSessionId,
      worldId,
    });
  }

  async function handleCityLoad(loadedCityCode, { authoritative = false, restoredTransition = null } = {}) {
    if (!isCurrent()) return;
    const liveCityCode = readLiveSubwayBuilderCityCode({ api });
    const currentRuntimeTileId = runtimeTileId();
    const pendingForLoadedCity = navigation.pendingFor(loadedCityCode);
    rememberNavigationCamera(pendingForLoadedCity);
    if (
      started && ready && !pendingForLoadedCity
      && liveCityCode && currentRuntimeTileId
      && liveCityCode === currentRuntimeTileId
      && loadedCityCode !== currentRuntimeTileId
    ) {
      const nativeSessionId = api.gameState.getGameSessionId?.() ?? null;
      const loadTraceId = createAuthoritativeLoadTraceId(
        'city-load-ignored',
        loadedCityCode,
        nativeSessionId,
      );
      const ignored = {
        phase: 'authoritative-load',
        loadTraceId,
        segment: 'lifecycle-city-load-ignored',
        reason: 'event-disagrees-with-live-store-and-runtime',
        loadedCityCode,
        liveCityCode,
        runtimeTileId: currentRuntimeTileId,
        nativeSessionId,
      };
      rejectUnsignaledStoreCityChanges = true;
      storeConfirmedAuthoritativeCity = false;
      diagnostics.cityStoreRepair = game.reassertLoadedCityCode(currentRuntimeTileId);
      recordAuthoritativeLoad(ignored);
      loadTrace('hook.city-load.ignored', ignored);
      ensurePanel();
      return;
    }
    currentCityCode(loadedCityCode);
    if (registration.cities.includes(loadedCityCode)) {
      // The native API can swallow an individual override registration error.
      // Rebind synchronously before React recomputes the city map style.
      refreshPilotCityBindings(api, { tileBase, cityCodes: [loadedCityCode] });
    }
    if (!registration.cities.includes(loadedCityCode)) {
      game.restoreNativeCommuteRules();
      return;
    }
    if (authoritative) observeNativeLoad();
    // StoreInitializer announces the city before applying the selected save.
    // A previous session's load event cannot authorize this temporary store.
    // Tracked tile navigation has its own native-load verification below.
    if (!pendingForLoadedCity && !hasLoadedNativeSession()) return;
    if (!started) return start(loadedCityCode, api.gameState.getSaveName?.() ?? loadedSaveName);
    const cityLoadSession = session;
    const cityLoadEpoch = loadEpoch;
    const ownsCityLoad = () => ownsSession(cityLoadSession) && loadEpoch === cityLoadEpoch;
    // onMapReady/onGameLoaded can start boot before onCityLoad arrives. Do not
    // race a second transition completion against that same boot: boot owns the
    // persisted handoff and clears the navigation token when it succeeds.
    if (!ready && startPromise) await startPromise;
    if (!ownsCityLoad()) return;
    const pending = pendingForLoadedCity;
    if (!ready && !pending) return;
    if (!pending) {
      const needsReload = !ready || runtimeTileId() !== loadedCityCode;
      if (needsReload) {
        return reloadLoadedSession(
          loadedCityCode,
          'city-load',
          api.gameState.getSaveName?.() ?? loadedSaveName,
          true,
        );
      }
      ensurePanel();
      return;
    }
    const cityLoadStartedAt = Date.now();
    let nativeSessionId = api.gameState.getGameSessionId();
    const ownsPendingNavigation = () => {
      const current = navigation.pendingFor(loadedCityCode);
      return ownsCityLoad() && current?.transitionId === pending.transitionId && current?.worldId === pending.worldId;
    };
    const loadTraceId = createAuthoritativeLoadTraceId(
      'tile-transition',
      loadedCityCode,
      nativeSessionId,
    );
    recordAuthoritativeLoad({
      phase: 'authoritative-load',
      loadTraceId,
      segment: 'lifecycle-transition-start',
      loadedCityCode,
      nativeSessionId,
      pending,
    });
    let nativeRestored = restoredTransition != null && restoredTransition === pending.transitionId;
    try {
      // Restoring the canonical network emits native route/schedule hooks. It
      // is a view change, not a player service edit, so keep those hooks from
      // scheduling a spurious midnight mode-share rebuild.
      ready = false;
      schematicContext?.refresh();
      settlementReady = false;
      demandContext?.refresh();
      if (!nativeRestored) {
        // StoreInitializer emits city-load before it reads/applies the staged
        // Native Save. Yield outside the runtime queue so that first native
        // loader can finish before verification consumes its one-use proof.
        const waitStartedAt = Date.now();
        const nativeLoad = await game.awaitNativeTileHandoff({ isCurrent: ownsPendingNavigation });
        if (!ownsPendingNavigation() || nativeLoad.state === 'cancelled') return;
        diagnostics.nativeHandoffLoadWait = { tileId: loadedCityCode, transitionId: pending.transitionId,
          state: nativeLoad.state, reason: nativeLoad.reason, waitVersion: nativeLoad.waitVersion,
          milliseconds: Date.now() - waitStartedAt };
        rendererMemory.recordActivity('tile.handoff.native-load-wait', diagnostics.nativeHandoffLoadWait);
        if (nativeLoad.state === 'timeout') {
          throw new Error('The native Tile View save is still loading. Preparation can be retried when it finishes.');
        }
        // loadInitialData creates a temporary UUID; the first loadSave restores
        // the authoritative one. Never bind the temporary city session here.
        nativeSessionId = api.gameState.getGameSessionId();
      }
      const identityBound = await identities.bind(nativeSessionId, pending.worldId, { force: true });
      if (!ownsPendingNavigation()) return;
      recordAuthoritativeLoad({
        phase: 'authoritative-load',
        loadTraceId,
        segment: 'transition-identity-bound',
        nativeSessionId,
        pendingWorldId: pending.worldId,
        identityBound,
      });
      if (!nativeRestored) {
        const completion = await runtime.completeStagedTransition(loadedCityCode, {
          loadTraceId,
          navigationTransition: pending,
          deferNativeCommutes: tileSimulationHandoff.accepts(pending) && tileSimulationHandoff.requested(),
          isCurrent: ownsPendingNavigation,
        });
        if (!ownsPendingNavigation() || completion?.status === 'cancelled') return;
        nativeRestored = true;
        // Native loadSave resets paused=true. Restore the source choice once,
        // after the verified native identity returns and while the independent
        // handoff hold still prevents either clock from advancing.
        const intent = tileSimulationHandoff.snapshot();
        if (ownsCityLoad() && tileSimulationHandoff.accepts(pending)
          && intent.nativeSessionId === api.gameState.getGameSessionId?.()
          && typeof intent.sourcePaused === 'boolean') {
          game.callbacks.getState().setTimeConfig({ paused: intent.sourcePaused });
        }
      }
      if (!ownsCityLoad()) return;
      await stampWorldIdentity(pending.worldId, loadTraceId);
      if (!ownsCityLoad()) return;
      recordWorldIdentity({ nativeSessionId, worldId: pending.worldId }, {
        saveName: api.gameState.getSaveName?.() ?? loadedSaveName,
        cityCode: loadedCityCode,
      });
      recordAuthoritativeLoad({
        phase: 'authoritative-load',
        loadTraceId,
        segment: 'lifecycle-transition-restored',
        runtimeView: runtime.diagnosticView(),
      });
      ready = true;
      schematicContext?.refresh();
      // A replacement native map can become available without another
      // onMapReady notification. Reacquire and attach before refreshing it.
      await reconcileLiveMap('tile-navigation-complete');
      if (!ownsCityLoad()) return;
      navigation.complete(pending);
      diagnostics.transitionMapRefresh = refreshCityScopedMapArtifacts({
        map: latestMap,
        controller: geographicContextController,
      });
      diagnostics.latestGridNavigation = { status: 'completed', tileId: loadedCityCode };
      ensurePanel();
      const finishedAt = Date.now();
      const measured = readPendingPerformance();
      globalThis.sessionStorage?.removeItem(PENDING_PERFORMANCE_KEY);
      const sample = {
        version: TILE_SIMULATION_HANDOFF_VERSION,
        transitionId: pending.transitionId ?? measured?.transitionId ?? null,
        fromTileId: measured?.fromTileId ?? null,
        toTileId: loadedCityCode,
        totalMilliseconds: measured?.startedAt ? finishedAt - measured.startedAt : null,
        stageMilliseconds: measured?.startedAt && measured?.stagedAt ? measured.stagedAt - measured.startedAt : null,
        nativeSaveTransport: measured?.nativeSaveTransport ?? 'native',
        nativeSaveStageMilliseconds: measured?.nativeSaveStageMilliseconds ?? null,
        completionMilliseconds: finishedAt - cityLoadStartedAt,
        navigationMilliseconds: measured?.stagedAt ? cityLoadStartedAt - measured.stagedAt : null,
        startHeapBytes: measured?.startHeapBytes ?? null,
        endHeapBytes: heapBytes(),
        completedAt: finishedAt,
        mapReadyAt: finishedAt,
        simulationReadyAt: null,
      };
      if (sample.startHeapBytes && sample.endHeapBytes) sample.heapDeltaBytes = sample.endHeapBytes - sample.startHeapBytes;
      recordAuthoritativeLoad({ phase: 'authoritative-load', loadTraceId, segment: 'tile-map-ready', ...sample });
      rendererMemory.recordActivity('tile.handoff.map-ready', {
        tileId: loadedCityCode, transitionId: sample.transitionId,
        durationMs: sample.totalMilliseconds, completionMs: sample.completionMilliseconds,
      });
      const sourceSessionId = tileSimulationHandoff.snapshot()?.nativeSessionId;
      const destinationCurrent = () => ownsCityLoad() && ready
        && currentCityCode() === loadedCityCode && api.gameState.getGameSessionId?.() === sourceSessionId;
      const preparation = tileSimulationHandoff.mapReady({
        transition: pending,
        isCurrent: destinationCurrent,
        prepareFinance: () => recalculateCrossModeShare('tile-transition', api.gameState.getCurrentDay?.() ?? null,
          false, cityLoadSession, destinationCurrent),
      });
      if (preparation) trackSimulationPreparation(preparation);
      else if (!tileSimulationHandoff.isPending()) {
        trackSimulationPreparation(deferStartupModeShare('tile-transition', api.gameState.getCurrentDay?.() ?? null, cityLoadSession));
      }
      await persistPerformance(sample);
      if (!ownsCityLoad()) return;
      console.info(`${logLabel} tile transition performance`, sample);
      const tileName = tileById.get(loadedCityCode)?.name ?? loadedCityCode;
      const seconds = sample.totalMilliseconds == null ? null : (sample.totalMilliseconds / 1000).toFixed(2);
      api.ui?.showNotification?.(
        seconds ? `${tileName} loaded in ${seconds} s` : `Now viewing ${tileName}`,
        'success',
        definition.identity.name,
      );
    } catch (error) {
      if (!ownsCityLoad()) return;
      if (tileSimulationHandoff.accepts(pending)) {
        tileSimulationHandoff.fail(error, () => ownsCityLoad()
          ? handleCityLoad(loadedCityCode, { authoritative: true,
            restoredTransition: nativeRestored ? pending.transitionId : null }) : null);
      }
      recordAuthoritativeLoad({
        phase: 'authoritative-load',
        loadTraceId,
        segment: 'lifecycle-transition-failed',
        error: error?.stack ?? error?.message ?? String(error),
      });
      console.error(`${logLabel} transition completion failed`, error);
      api.ui?.showNotification?.(`Tile switch failed: ${error.message}`, 'error', definition.identity.name);
    }
  }

  async function ensureLifecyclePanel() {
    if (!isCurrent()) return;
    attachAutosaveIdleGuard();
    attachNativeZoomRefreshGuard();
    const loadedCityCode = currentCityCode();
    if (!registration.cities.includes(loadedCityCode)) return;
    if (!hasLoadedNativeSession()) {
      diagnostics.lifecycle = {
        status: 'waiting-for-native-game-load',
        cityId: loadedCityCode,
        capturedAt: Date.now(),
      };
      return;
    }
    if (started && !ready) return;
    await start(loadedCityCode);
    ensurePanel();
  }

  function repairLoadedMap(map, reason) {
    if (!isCurrent() || latestMap !== map || map?._removed) return;
    const loadedCityCode = currentCityCode();
    if (!registration.cities.includes(loadedCityCode)) return;
    if (rejectUnsignaledStoreCityChanges && runtimeTileId() === loadedCityCode) {
      diagnostics.cityStoreRepair = {
        reason,
        ...game.reassertLoadedCityCode(loadedCityCode),
      };
    }
    refreshPilotCityBindings(api, { tileBase, cityCodes: [loadedCityCode] });
    diagnostics.tileSource = {
      reason,
      ...repairPilotMapTileSource(map, loadedCityCode, { tileBase }),
    };
    diagnostics.mapCameraRepair = {
      reason,
      ...repairPilotMapCamera(map, loadedCityCode, {
        force: navigationCamera?.tileId === loadedCityCode && !navigationCamera.maps.has(map),
      }),
    };
    if (navigationCamera?.tileId === loadedCityCode && diagnostics.mapCameraRepair.status === 'recentered') navigationCamera.maps.add(map);
    if (diagnostics.tileSource.status === 'repaired') {
      console.warn(`${logLabel} repaired stale native tile source`, diagnostics.tileSource);
    }
    if (diagnostics.mapCameraRepair.status === 'recentered') {
      console.warn(`${logLabel} recentered stale native tile camera`, diagnostics.mapCameraRepair);
    }
  }

  async function reconcileLiveMap(reason) {
    const owner = session;
    const cityCode = currentCityCode();
    // Native city loading can finish before React publishes its new map.
    // Keep the navigation pending until that map exists, without attaching an
    // ended session's controllers if another lifecycle takes over meanwhile.
    for (let attempt = 0; attempt < 100; attempt++) {
      if (!ownsSession(owner) || currentCityCode() !== cityCode) return;
      const liveMap = api.utils?.getMap?.();
      const map = liveMap ?? latestMap;
      if (map && !map._removed) {
        attachRuntimeMap(map, reason);
        return;
      }
      if (!map && reason === 'startup') return;
      diagnostics.mapAttachment = {
        version: 'live-map-reattachment-v2', reason, cityCode, status: 'waiting-for-live-map',
      };
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('The native map was not available after the tile loaded');
  }

  function attachRuntimeMap(map, reason) {
    if (!isCurrent() || !map || map._removed) return;
    rememberNavigationCamera(navigation.pending());
    if (latestMap && tileSourceStyleHandler) {
      try { latestMap.off?.('style.load', tileSourceStyleHandler); } catch {}
    }
    const loadedCityCode = currentCityCode();
    const ownsLoadedCity = syncCityScopedMapControllers({
      map,
      cityCode: loadedCityCode,
      cityCodes: registration.cities,
      controllers: [crossDemandController, projectionOverlayController, geographicContextController],
    });
    latestMap = map;
    schematicContext?.refresh();
    diagnostics.mapAttachment = {
      version: 'live-map-reattachment-v2',
      reason,
      cityCode: loadedCityCode,
      status: ownsLoadedCity ? 'attached' : 'foreign-city',
      liveMapMatches: api.utils?.getMap?.() === map,
    };
    roadLabelSourceGuard.attach(map);
    if (!ownsLoadedCity) {
      detachAutosaveIdleGuard();
      detachNativeZoomRefreshGuard();
      tileCacheBudget.attach(null);
      tileSourceStyleHandler = null;
      return;
    }
    tileCacheBudget.attach(map);
    rendererMemory.recordActivity('map.attached', { tileId: loadedCityCode, reason });
    stabilizeMapLayerMoves(map);
    diagnostics.mapZoom = relaxMapZoomLimits(map, { sourceMinZoom: tileCatalog.basemapMinZoom });
    tileSourceStyleHandler = () => {
      const refresh = () => repairLoadedMap(map, 'style-load');
      globalThis.requestAnimationFrame?.(refresh) ?? refresh();
    };
    map.on?.('style.load', tileSourceStyleHandler);
    repairLoadedMap(map, reason);
    void ensureLifecyclePanel();
  }

  ownedHooks.onGameInit(() => { void handleGameInitialized(); });
  ownedHooks.onGameLoaded((saveName) => { void handleGameLoaded(saveName); });
  ownedHooks.onGameSaved((saveName) => { void handleGameSaved(saveName); });
  ownedHooks.onMapReady(map => attachRuntimeMap(map, 'map-ready'));
  ownedHooks.onCityLoad(handleCityLoad);
  registerCrossTileClockHooks(ownedHooks, {
    hourChanged: () => { if (isCurrent() && ownsCurrentCity()) void settleCrossTileCommutes('hourly'); },
    dayChanged: () => {
      if (isCurrent() && ownsCurrentCity()) void flushMidnightCommutes()
        ?.catch(error => console.warn(`${logLabel} midnight commute refresh failed`, error));
    },
  });
  registerModeShareInvalidationHooks(ownedHooks, { scheduleChanged, fareChanged });
  ownedHooks.onGameEnd(() => {
    if (!isCurrent()) return;
    detachAutosaveIdleGuard();
    detachNativeZoomRefreshGuard();
    tileCacheBudget.attach(null);
    rendererMemory.recordActivity('game.end', { tileId: currentCityCode() });
    const pending = navigation.pending();
    if (pending) {
      // Route navigation briefly presents as a native game end/init pair.
      // Tearing down `started` here makes onGameInit replace the World and
      // discards the in-memory rail/ledger handoff before onCityLoad can use it.
      ready = false;
      schematicContext?.refresh();
      settlementReady = false;
      demandContext?.refresh();
      loadedSaveName = null;
      loadTrace('hook.game-end.ignored', {
        reason: 'tile-navigation',
        pendingNavigation: pending,
      });
      return;
    }
    loadEpoch++;
    startupDemandSettlement?.cancel();
    runtime.abandonStagedTransition({ transitionId: tileSimulationHandoff.snapshot()?.transitionId });
    void tileSimulationHandoff.cancel();
    void cachedSimulation.setEnabled(false, { hydrateNative: false });
    game.cancelNativeTileHandoff();
    session?.dispose();
    navigationCamera = null;
    renderDistanceToolbarRegistered = false;
    started = false;
    startPromise = null;
    requestedSessionReload = null;
    sessionReloadPromise = null;
    gameLoadObserved = false;
    loadedNativeSessionId = null;
    loadedNativeCityCode = null;
    ready = false;
    schematicContext?.refresh();
    settlementReady = false;
    demandContext?.refresh();
    loadedSaveName = null;
    authoritativeCityCode = null;
    storeConfirmedAuthoritativeCity = false;
    rejectUnsignaledStoreCityChanges = false;
    if (latestMap && tileSourceStyleHandler) {
      try { latestMap.off?.('style.load', tileSourceStyleHandler); } catch {}
    }
    tileSourceStyleHandler = null;
    latestMap = null;
    game.restoreNativeCommuteRules();
  });
  diagnostics.nativeReloadRecovery = {
    installed: nativeReloadRecovery.installed,
    version: nativeReloadRecovery.version ?? null,
    mode: nativeReloadRecovery.mode ?? null,
    snapshot: () => nativeReloadRecovery.snapshot?.() ?? null,
  };
  diagnostics.nativeAutosaveIdle = { snapshot: () => autosaveIdleGuard?.snapshot?.() ?? { installed: false } };
  diagnostics.nativeZoomRefresh = {
    snapshot: () => nativeZoomRefreshGuard?.snapshot?.() ?? { installed: false },
    reset: () => nativeZoomRefreshGuard?.reset?.(),
    setEnabled: value => nativeZoomRefreshGuard?.setEnabled?.(value),
  };
  console.info(`${logLabel} registered`, registration);
  schematicContext = registerSchematicContext({
    definition, tileCatalog, tileUrl: city => tileUrl(city, tileBase), loadVegetation: worldVegetationLoader,
    readState: () => ({
      owned: isCurrent() && ownsCurrentCity(), cityCode: currentCityCode(),
      sessionId: api.gameState.getGameSessionId?.() ?? null, generation: loadEpoch,
      ready: ready && Boolean(latestMap) && runtimeTileId() === currentCityCode(),
    }),
  });
  hookDisposers.push(runtime.subscribe(event => {
    schematicContext.refresh(event.type === 'projection-changed');
    demandContext.refresh();
  }, { includeView: false }));
  const controller = Object.freeze({
    cachedSimulation,
    simulationControls,
    stationNames,
    modePreferences,
    platformRelease: OPEN_WORLD_PLATFORM_RELEASE,
    definition,
    diagnostics,
    registration,
    status: 'active',
    lifecycle: Object.freeze({
      gameInit: handleGameInitialized,
      gameLoaded: handleGameLoaded,
      cityLoad: handleCityLoad,
    }),
    dispose() {
      if (moduleDisposed) return;
      demandForecast.flush(); demandForecast.reset();
      loadEpoch++;
      startupDemandSettlement?.cancel();
      runtime.abandonStagedTransition({ transitionId: tileSimulationHandoff.snapshot()?.transitionId });
      void tileSimulationHandoff.cancel();
      game.cancelNativeTileHandoff();
      moduleDisposed = true;
      releaseUltraSpeedOwner();
      schematicContext.dispose();
      demandContext.dispose();
      void cachedSimulation.dispose();
      prototypeSaveWriter.dispose();
      managerProcessing.dispose();
      stationNames.dispose();
      for (const unsubscribe of hookDisposers.splice(0)) {
        try { unsubscribe(); } catch {}
      }
      session?.dispose();
      nativeReloadRecovery.dispose();
      roadLabelSourceGuard.dispose();
      detachAutosaveIdleGuard();
      detachNativeZoomRefreshGuard();
      tileCacheBudget.dispose();
      rendererMemory.dispose();
      rendererRecorder?.dispose();
      if (latestMap && tileSourceStyleHandler) {
        try { latestMap.off?.('style.load', tileSourceStyleHandler); } catch {}
      }
      tileSourceStyleHandler = null;
      latestMap = null;
      game.restoreNativeCommuteRules();
      if (globalThis[activeRuntimeKey] === controller) delete globalThis[activeRuntimeKey];
    },
  });
  globalThis[activeRuntimeKey] = controller;
  roadLabelSourceGuard.attach(latestMap);
  attachAutosaveIdleGuard();
  attachNativeZoomRefreshGuard();
  return controller;
}
