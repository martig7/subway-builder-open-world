import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareManagerRoutes } from '../scripts/manager-routing-pool.mjs';
import { pipelineManagerFares } from '../scripts/manager-fare-pipeline.mjs';
import { prepareCrossTileModeShares, finishCrossTileModeShares, createNetworkProfile } from '../src/runtime/cross-tile-mode-choice.js';

const input = () => ({ crossDemand: { schemaVersion: 1, tileId: 'A',
  points: [['h', 0, 0, 'A'], ['w', .1, 0, 'A']], gateways: ['local'],
  pops: Array.from({ length: 16 }, (_, i) => ['p'+i, 100, 0, 1, 0, 3600, 25000, 25000, 64000]),
  popFields: ['id','mass','homeIndex','workIndex','gatewayIndex','drivingSeconds','drivingDistance','homeDepartureTime','workDepartureTime'] },
networkProfiles: { A: createNetworkProfile({ tileId: 'A',
  stations: [0,1].map(i=>({id:'s'+i,coords:[i*.1,0],stNodeIds:['n'+i],nearbyStations:[]})),
  routes: [{ id:'r', idealTrainCount:2, capacityPerTrain:50, stNodes:[{id:'n0'},{id:'n1'}],
    stComboTimings:[{stNodeIndex:0,arrivalTime:0,departureTime:20},{stNodeIndex:1,arrivalTime:600,departureTime:620}] }],
  trains:[{id:'t',routeId:'r'}] }) }, gatewayCatalog: {}, fare:2 });
const output = batch => { const { routingStats, ...result } = finishCrossTileModeShares(batch, new Map(batch.fareRequests.map(r=>[r.key,{total:2,revenueByRoute:{r:2}}]))); return result; };
for (const workers of [2,4]) test(`${workers} routing workers preserve ordered capacity, fares and journeys`, async () => {
  const request=input(), reference=prepareCrossTileModeShares(request);
  const actual=await prepareManagerRoutes(request,{workers});
  assert.deepEqual(output(actual),output(reference));
  assert.deepEqual(actual.fareRequests,reference.fareRequests);
});

test('fare pipeline fills its bounded window and accepts reordered replies', async () => {
  const requests=Array.from({length:384},(_,i)=>({key:String(i)})), sent=[], pending=[];
  let maximum=0;
  const quotes=await pipelineManagerFares({requests,sharedStations:true,
    send: async batch=>{sent.push(batch);pending.push(batch);maximum=Math.max(maximum,pending.length);},
    nextReply: async()=>{assert.ok(pending.length);const batch=pending.pop();return{sequence:batch.sequence,quotes:batch.requests.map(r=>[r.key,{total:Number(r.key)}])};} });
  assert.equal(maximum,4); assert.equal(sent.length,6); assert.equal(quotes.size,384);
  assert.equal(quotes.get('383').total,383);
});
