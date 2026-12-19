import test from 'node:test';
import assert from 'node:assert/strict';
import { compactRevenueProfile, createCompactDemandForecast } from '../src/runtime/compact-demand-forecast.js';
import { cachedSimulationPosting } from '../src/runtime/cached-simulation-posting.js';
import { WorldTileRuntime } from '../src/runtime/world-tile-runtime.js';
import { createCommuteEntry, applyModeShares } from '../src/runtime/cross-tile-commute-engine.js';

const profile = (rate, size = 360) => ({ hourly: Array.from({ length: 24 }, (_, hour) => ({ revenue: rate,
  revenueByRoute: { r: rate }, completedCommutes: [0,1].map(i => ({ popId: `private-point-${i}`, size: size/2,
    origin: 'home', stationRoutes: [{ routeId:'r',stationIds:['private-home','private-job'] }], journeyStart:hour*3600,journeyEnd:hour*3600+100 })) })) });
function fixture() {
  const values=new Map(),receipts=new Set(),postings=[];
  let world='world';
  const state={cityCode:'A',gameSessionId:'save',timeConfig:{elapsedSeconds:0},money:100,totalLifetimeRidership:0};
  const options={cache:{read:async key=>values.get(key),write:async(key,value)=>{values.set(key,structuredClone(value));return true;}},
    context:()=>({worldId:world,network:'unchanged'}),getState:()=>state,
    post:posting=>{postings.push(posting);if(receipts.has(posting.postingId))return{applied:false};receipts.add(posting.postingId);state.money+=posting.revenue;return{applied:true};}};
  return{state,values,postings,options,controller:createCompactDemandForecast(options),changeWorld:()=>{world='other'}};
}
test('disk forecast excludes points, assignments, balances, settlement cursors and receipts',async()=>{
  const f=fixture();await f.controller.replace({tiles:{A:profile(100),B:profile(200)},cross:profile(300)});
  const text=JSON.stringify([...f.values.values()]);
  for(const forbidden of ['private-point','private-home','private-job','wallet','money','cursor','receipt','assignments'])assert.equal(text.includes(forbidden),false,forbidden);
  assert.equal(f.controller.profileForTile('A').hourly[0].completedCommutes[0].size,360);
  const reference=cachedSimulationPosting({profile:profile(100),expenses:{},from:0,to:86400,sessionId:'test'});
  const compact=cachedSimulationPosting({profile:compactRevenueProfile(profile(100)),expenses:{},from:0,to:86400,sessionId:'test'});
  assert.equal(compact.revenue,reference.revenue);
  assert.equal(compact.completedCommutes.reduce((n,c)=>n+c.size,0),reference.completedCommutes.reduce((n,c)=>n+c.size,0));
});
test('retiring a forecast before loading a later checkpoint in the same session skips the saved interval', async () => {
  const f = fixture();
  f.state.timeConfig.elapsedSeconds = 29962.5;
  await f.controller.replace({ tiles: { A: profile(100), B: profile(200) }, cross: profile(300) });
  f.controller.reset();
  f.state.timeConfig.elapsedSeconds = 33355;
  f.controller.flush();
  await f.controller.restore();
  f.controller.flush();
  assert.deepEqual(f.postings, []);
  f.state.timeConfig.elapsedSeconds += 3600;
  f.controller.flush();
  assert.equal(f.postings.length, 1);
  assert.equal(f.state.money, 600);
});

test('replacement settles old rates to the exact instant and never pays active native demand twice',async()=>{
  const f=fixture();await f.controller.replace({tiles:{A:profile(100),B:profile(200)},cross:profile(300)});
  f.state.timeConfig.elapsedSeconds=1800;
  await f.controller.replace({tiles:{A:profile(1000),B:profile(400)},cross:profile(600)});
  assert.equal(f.state.money,350,'only inactive B + cross rates, for half an hour');
  f.state.timeConfig.elapsedSeconds=3600;f.controller.flush();f.controller.flush();
  assert.equal(f.state.money,850);
  assert.equal(f.state.totalLifetimeRidership,720);
  assert.equal(f.postings.length,2);
  assert.equal(f.postings[0].targetElapsedSeconds,1800);
  assert.equal(f.postings[1].targetElapsedSeconds,3600);
});
test('a first cache miss catches up only its unpaid background interval after preparation',async()=>{
  const f=fixture();assert.equal(await f.controller.restore(),false);
  assert.equal(f.controller.snapshot().owned,true);
  f.state.timeConfig.elapsedSeconds=1800;
  await f.controller.replace({tiles:{A:profile(100),B:profile(200)},cross:profile(300)});
  assert.equal(f.state.money,350);assert.equal(f.state.totalLifetimeRidership,360);
  f.controller.flush();assert.equal(f.state.money,350);
});
test('opening an older save restores rates without replaying newer earned money or ridership',async()=>{
  const f=fixture();await f.controller.replace({tiles:{A:profile(100),B:profile(200)},cross:profile(300)});
  f.state.timeConfig.elapsedSeconds=7200;f.controller.flush();
  f.state.money=100;f.state.totalLifetimeRidership=0;f.state.timeConfig.elapsedSeconds=900;
  const reopened=createCompactDemandForecast(f.options);assert.equal(await reopened.restore(),true);
  assert.equal(f.state.money,100);assert.equal(f.state.totalLifetimeRidership,0);
  f.state.timeConfig.elapsedSeconds=1800;reopened.flush();
  assert.equal(f.state.money,225);assert.equal(f.state.totalLifetimeRidership,180);
  f.state.cityCode='foreign';f.state.timeConfig.elapsedSeconds=3600;reopened.flush();
  assert.equal(f.state.money,225,'an unsupported city cannot receive this World forecast');f.state.cityCode='A';
  f.changeWorld();f.state.timeConfig.elapsedSeconds=3600;reopened.flush();
  assert.equal(f.state.money,225,'another World never receives this forecast');
});
test('bad disk forecast is a cache miss and a failed post leaves its interval retryable',async()=>{
  const f=fixture();await f.controller.replace({tiles:{A:profile(100),B:profile(200)},cross:profile(300)});
  const key=f.controller.snapshot().key;f.values.get(key).cross.hourly[0].revenue=-1;
  assert.equal(await createCompactDemandForecast(f.options).restore(),false);
  let fail=true;
  const c=createCompactDemandForecast({...f.options,post:p=>{if(fail)throw Error('post failed');return f.options.post(p);}});
  await c.replace({tiles:{A:profile(100),B:profile(200)},cross:profile(300)});
  f.state.timeConfig.elapsedSeconds=1800;assert.throws(()=>c.flush(),/post failed/);
  fail=false;c.flush();assert.equal(f.state.money,350);
});

test('world forecast reproduces daily cross fares and riders without mutating the financial timeline',async()=>{
  const entry=createCommuteEntry({id:'flow',homeTileId:'A',workTileId:'B',gatewayId:'g',mass:100,tripType:'oneWay',departureHour:7});
  const world={worldId:'world',worldTime:0,wallet:12345,farePolicy:{fare:3},gatewayLedger:{flow:entry},gatewayCatalog:{g:{capacityPerHour:1000}},
    backgroundNativeFinance:{tileRevenueProfiles:{A:profile(100),B:profile(200)}}};
  applyModeShares(world,new Map([['A|B|g',{walking:0,driving:0,transit:100,unknown:0}]]),{transitJourneys:new Map([['A|B|g',[{popId:'private-point',transitMass:100,fare:3,revenueByRoute:{r:3},stationRoutes:[{routeId:'r',stationIds:['s0','s1']}],totalClockSeconds:600}]]])});
  const runtime=new WorldTileRuntime({game:{},tilePackages:{},worldState:{},tileIds:['A','B']});runtime.world=world;
  const before=structuredClone(world),snapshot=await runtime.compactForecastSnapshot();
  assert.deepEqual(world,before,'forecast construction must never advance or restore money');
  assert.equal(snapshot.cross.hourly.reduce((sum,row)=>sum+row.revenue,0),100*3*365);
  assert.equal(snapshot.cross.hourly.flatMap(row=>row.completedCommutes).reduce((sum,c)=>sum+c.size,0),100);
});
