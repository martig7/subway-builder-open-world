import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldTileRuntime } from '../src/runtime/world-tile-runtime.js';
import { FakeGameAdapter } from '../src/runtime/adapters/fake-game-adapter.js';
import { MemoryTilePackageAdapter } from '../src/runtime/adapters/memory-tile-package-adapter.js';
import { ModStorageWorldStateAdapter } from '../src/runtime/adapters/mod-storage-world-state-adapter.js';
import { NativeRevenueAccrual } from '../src/runtime/native-revenue-accrual.js';
import { calculateCrossTileModeShares, createNetworkProfile } from '../src/runtime/cross-tile-mode-choice.js';
import { evaluateOffTileNativeDemand } from '../src/runtime/off-tile-native-demand.js';
import { beginCapacityEvaluation } from '../src/runtime/transit-capacity.js';

async function fixture() {
  const game = new FakeGameAdapter();
  Object.assign(game.native, { gameSessionId: 'handoff-capacity',
    stations: [{ id: 'a', coords: [0,0], stNodeIds: ['na'], buildType: 'constructed' },
      { id: 'b', coords: [.1,0], stNodeIds: ['nb'], buildType: 'constructed' }],
    stNodes: [{ id: 'na', stationId: 'a' }, { id: 'nb', stationId: 'b' }],
    routes: [{ id: 'R', trainType: 'metro', carsPerTrain: 1, idealTrainCount: 1,
      stNodes: [{id:'na'},{id:'nb'},{id:'na'}], stComboTimings: [
        {stNodeIndex:0,arrivalTime:0,departureTime:20}, {stNodeIndex:1,arrivalTime:580,departureTime:600},
        {stNodeIndex:2,arrivalTime:1180,departureTime:1200}] }], trains: [], tracks: [], trackGroups: [] });
  game.captureTrainTypes = () => [{id:'metro',stats:{capacityPerCar:10,carsPerCarSet:1}}];
  game.captureCrossTileNetworkProfile = tileId => createNetworkProfile({tileId,stations:game.native.stations,
    routes:game.native.routes,trainTypes:game.captureTrainTypes()});
  const nativeDemand = { points: [{id:'h',location:[0,0]},{id:'w',location:[.1,0]}],
    pops: [{id:'p',size:50,residenceId:'h',jobId:'w',drivingSeconds:3600,drivingDistance:25000,
      homeDepartureTime:28800,workDepartureTime:61200}] };
  const crossDemand = {schemaVersion:1,gateways:['local'],points:[['h',0,0,'A'],['w',.1,0,'C']],
    pops:[['cross',50,0,1,0,3600,25000,28800]],popFields:['id','mass','home','work','gateway','drivingSeconds','drivingDistance','homeDepartureTime']};
  const commuteCatalog = { buildHash:'handoff',gateways:[],buckets:[] };
  const packages = new MemoryTilePackageAdapter(Object.fromEntries(['A','B','C'].map(id=>[id,{
    manifest:{schemaVersion:1,tileId:id,cityCode:id,dataFiles:{}},nativeDemand,crossDemand,commuteCatalog,demand:[] }])));
  const calls={native:[],active:[],cross:0};
  const identities={A:'artifact-a',B:'artifact-b',C:'artifact-c'};
  packages.nativeDemandCacheIdentity=id=>identities[id];
  const load=packages.loadNativeDemand.bind(packages);
  packages.loadNativeDemand=async id=>{calls.native.push(id);return load(id)};
  packages.prepareActiveNativeDemand=async ({tileId})=>{
    calls.active.push(tileId);
    const profile=createNetworkProfile({tileId,stations:game.native.stations,routes:game.native.routes,trainTypes:game.captureTrainTypes()});
    const result=evaluateOffTileNativeDemand({tileId,worldId:game.native.gameSessionId,capacityScope:`open-world:${game.native.gameSessionId}`,
      networkProfile:profile,globalNativeState:game.native,demand:nativeDemand,includeAssignments:true,farePolicy:{fare:game.native.transitCost}});
    return {...result,profile:{...result.profile,source:'active-tile-prepared'}};
  };
  const runtime=new WorldTileRuntime({game,tilePackages:packages,worldState:new ModStorageWorldStateAdapter(),
    tileCatalog:{tiles:['A','B','C'].map(id=>({id,bounds:[-1,-1,1,1]}))},
    getNativeSessionId:()=>game.native.gameSessionId,revenueAccrual:new NativeRevenueAccrual({adapter:game}),
    backgroundNativeExpenses:false,evaluateCrossModeShares:input=>{calls.cross++;return calculateCrossTileModeShares(input)},
    initialWorld:{activeTileId:'A',cohorts:[]}});
  await runtime.boot('handoff-capacity','A');
  const result=await runtime.recalculateCrossTileModeShare({reason:'startup'});
  assert.equal(result.nativeFinanceProfile.status,'ready',JSON.stringify(result.nativeFinanceProfile));
  calls.native.length=calls.active.length=calls.cross=0;
  return {runtime,game,packages,calls,identities};
}

test('a capacity-bearing tile handoff preserves unrelated owned allocations instead of rerouting the whole World',async()=>{
  const {runtime,calls,game}=await fixture();
  const before=structuredClone(runtime.world.backgroundNativeFinance.tileRevenueProfiles.C);
  assert.ok(before.capacityReservations.length>0,'fixture must exercise shared seats');
  await runtime.stageNavigationTransition('B');
  await runtime.completeStagedTransition('B',{deferNativeCommutes:true});
  await runtime.recalculateCrossTileModeShare({reason:'tile-transition'});
  assert.equal(calls.native.includes('C'),false,'unchanged tile C must not be routed again after a view change');
  assert.deepEqual(runtime.world.backgroundNativeFinance.tileRevenueProfiles.C,before);
  assert.ok(calls.cross<=1,'cross choices refresh once if the captured routing context changes');
  const budget=beginCapacityEvaluation({tileId:'C',capacityScope:'open-world:handoff-capacity',
    networkProfile:game.captureCrossTileNetworkProfile('C')},'inspect-all').input.capacityBudget;
  const seats=new Map();
  for(const [route,departure,segment,people] of budget.reservations){
    const key=JSON.stringify([route,departure,segment]);seats.set(key,(seats.get(key)??0)+people);
  }
  assert.ok([...seats.values()].every(people=>people<=10),'reused claims and refreshed journeys must share the same ten seats');
});

for(const change of ['fare','service','rules','artifact','revision','session'])test(`owned native allocations reject changed ${change}`,async()=>{
  const {runtime,game,calls,identities}=await fixture();
  if(change==='fare')game.native.transitCost++;
  if(change==='service')game.native.routes[0].idealTrainCount++;
  if(change==='rules')game.capturePathfindingRules=()=>({MAX_WALK_TO_FROM_STATION:123});
  if(change==='artifact')identities.C='replacement-artifact';
  if(change==='revision'){
    runtime.demandExtensions={cacheKeyFor:id=>id==='C'?'changed-demand':null,crossKeyFor:()=>null,
      extensionsFor:async()=>[],flush:async()=>{},assertSaveReady:()=>{}};
  }
  if(change==='session')game.native.gameSessionId='another-session';
  runtime.markDerivedNetworkDirty('test-change');
  await runtime.recalculateCrossTileModeShare({reason:'network-change',force:true});
  assert.ok(calls.native.includes('C'),`changed ${change} must invalidate the owned result`);
});

test('cross allocation reuse validates its context and respects an explicit refresh',async()=>{
  const {runtime,calls,game}=await fixture();
  const before=structuredClone(runtime.world.crossPopModeChoices);
  const reused=await runtime.recalculateCrossTileModeShare({reason:'manual'});
  assert.equal(reused.status,'cached');
  assert.equal(calls.cross,0);
  assert.deepEqual(runtime.world.crossPopModeChoices,before);
  await runtime.recalculateCrossTileModeShare({reason:'manual',force:true});
  assert.equal(calls.cross,1);
  game.native.clock+=3600;
  await runtime.recalculateCrossTileModeShare({reason:'manual'});
  assert.equal(calls.cross,2,'a changed departure context cannot reuse the claim');
});
