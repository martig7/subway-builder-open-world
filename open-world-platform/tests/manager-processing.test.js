
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createManagerProcessing, readManagerDemandResponse } from '../src/runtime/manager-processing.js';
import { emitProcessingValue, emitProcessingAssignments, processingReplacer } from '../scripts/manager-processing-helper.mjs';
import { createOffMainThreadNativeDemandEvaluator } from '../src/runtime/embedded-tile-package-adapter.js';
import { compactManagerDemand } from '../src/runtime/active-demand-preparation.js';
import { nativeSaveJsonChunks } from '../src/runtime/prototype-tile-save-client.js';
import { runNativeDemandWorkerJob } from '../src/runtime/native-demand-worker-job.js';
import { createNetworkProfile, calculateCrossTileModeShares } from '../src/runtime/cross-tile-mode-choice.js';

const profile = () => createNetworkProfile({tileId:'A',trains:[{id:'t',routeId:'r'}],
 stations:[0,1].map(i=>({id:'s'+i,coords:[i*.1,0],stNodeIds:['n'+i]})),
 routes:[{id:'r',idealTrainCount:2,stNodes:[{id:'n0'},{id:'n1'}],
 stComboTimings:[{stNodeIndex:0,arrivalTime:0,departureTime:20},{stNodeIndex:1,arrivalTime:600,departureTime:620}]}]});
const demand = {points:[{id:'h',location:[0,0]},{id:'w',location:[.1,0]}],
 pops:[{id:'p',size:100,residenceId:'h',jobId:'w',drivingSeconds:3600,drivingDistance:25000,homeDepartureTime:25000,workDepartureTime:64000}]};
const input = () => ({tileId:'A',worldId:'test',includeAssignments:true,networkProfile:profile(),farePolicy:{fare:2}});
async function helper(request, bytes, quoteFares, context, frames) {
 const root=await mkdtemp(path.join(os.tmpdir(),'ow-processing-'));
 let child;
 try {
  await writeFile(path.join(root,'request.json'),JSON.stringify({version:'manager-processing-v1',...request},processingReplacer));
  await writeFile(path.join(root,'input.bin'),bytes ?? new Uint8Array());
  if(context)await writeFile(path.join(root,'context.json'),context);
  child=spawn(process.execPath,['--max-old-space-size=256',fileURLToPath(new URL('../scripts/manager-processing-helper.mjs',import.meta.url)),root,path.join(root,'cache')],{stdio:['pipe','pipe','pipe'],windowsHide:true});
  let wire='';if(frames)child.stdout.on('data',bytes=>{wire+=bytes.toString()});
  let error=''; child.stderr.on('data',bytes=>{error=(error+bytes.toString()).slice(-4096)});
  const exited=once(child,'exit'), assignments=[];
  const value=await readManagerDemandResponse(new Response(Readable.toWeb(child.stdout)),{
   onAssignments:rows=>assignments.push(...rows),onReset:()=>{assignments.length=0},quoteFares,
   reply:async value=>{child.stdin.write(JSON.stringify(value,processingReplacer)+'\n')}});
  const [code]=await exited; assert.equal(code,0,error);
  if(frames)frames.push(...wire.trim().split('\n').map(line=>JSON.parse(line)));
  return {...value,...(['assignments','journeys'].includes(request.cacheMode)?{assignments}:{})};
 } finally { if(child?.exitCode===null)child.kill(); await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100}); }
}
test('separate demand helper preserves assignments, profile and finance',async()=>{
 const bytes=new TextEncoder().encode(JSON.stringify(demand)),request=input(),assignments=[];
 const direct=await runNativeDemandWorkerJob({bytes,input:request,cacheMode:'assignments'},{emitAssignments:rows=>assignments.push(...rows)});
 const actual=await helper({kind:'native-demand',input:request,cacheMode:'assignments'},bytes);
 assert.deepEqual(actual.assignments,assignments);
 assert.deepEqual(actual.profile,direct.profile);
 assert.equal(actual.diskCache,'written');
});

test('manager-owned journeys return identical modes and finance without sending path geometry',async()=>{
 const bytes=new TextEncoder().encode(JSON.stringify(demand)),request=input(),assignments=[];
 const direct=await runNativeDemandWorkerJob({bytes,input:request,cacheMode:'assignments'},{emitAssignments:rows=>assignments.push(...rows)});
 const frames=[];
 const actual=await helper({kind:'native-demand',input:request,cacheMode:'journeys'},bytes,null,null,frames);
 assert.equal(actual.journeyResults?.version,'manager-journey-results-v1');
 assert.equal(actual.journeyResults.count,demand.pops.length);
 assert.deepEqual(actual.profile,direct.profile);
 assert.equal(actual.assignments.length,assignments.length);
 for(let i=0;i<assignments.length;i++)for(const direction of ['homeToWork','workToHome']){
  const {transitPaths,...expected}=assignments[i].commutes[direction];
  assert.deepEqual(actual.assignments[i].commutes[direction],{...expected,transitPaths:[]});
 }
 assert.ok(!JSON.stringify(frames).includes('fromStopCoords'),'geometry must remain in the manager');
});

test('renderer validates and retires manager result generations through the same processing client',async()=>{
 const id='a'.repeat(32),handleId='b'.repeat(32),request=input(),profile={evaluationKey:'exact'},frames=[];
 const compact=[{id:'p',commutes:{homeToWork:{transitPaths:[]}}}];
 await emitProcessingValue({profile,journeyResults:{version:'manager-journey-results-v1',id:handleId,
   scope:{tileId:'A',nativeSessionId:'test',evaluationKey:'exact'},count:1,chunks:1}},frame=>frames.push(frame));
 const calls=[];
 const client=createManagerProcessing({baseUrl:'http://127.0.0.1:8799',fetchFn:async(url,options)=>{
   const route=new URL(url).pathname;calls.push({route,body:options?.body});
   if(route.endsWith('/begin'))return Response.json({id});
   if(route.endsWith('/run'))return new Response([{type:'assignments',assignments:compact},...frames,
     {type:'complete',version:'manager-processing-helper-v1'}].map(value=>JSON.stringify(value)).join('\n')+'\n');
   if(route.endsWith('/read'))return Response.json([{id:'p',commutes:{homeToWork:{transitPaths:['exact-path']}}}]);
   return Response.json({});
 }});
 const result=await client.evaluateNative(new TextEncoder().encode('{}'),request,{cacheMode:'assignments',managerOwnedJourneys:true});
 assert.equal(JSON.parse(calls.find(c=>c.route.endsWith('/begin')).body).cacheMode,'journeys');
 assert.deepEqual(result.assignments,compact);
 const chunks=[];for await(const rows of result.journeys.assignments())chunks.push(...rows);
 assert.equal(chunks[0].commutes.homeToWork.transitPaths[0],'exact-path');
 await result.journeys.release();await result.journeys.release();
 assert.equal(calls.filter(c=>c.route.endsWith('/release')).length,1);
 await assert.rejects(result.journeys.read({ids:['p']}),/released/);
 client.dispose();
});

test('cross-demand sends each fare station once across multiple native quote batches',async()=>{
 const count=70,stations=[],routes=[],trains=[],points=[],pops=[];
 for(let i=0;i<count;i++){
  stations.push(...[0,1].map(j=>({id:`s${i}-${j}`,coords:[i*.2+j*.1,0],stNodeIds:[`n${i}-${j}`],nearbyStations:[],buildType:'constructed'})));
  routes.push({id:`r${i}`,idealTrainCount:2,stNodes:[{id:`n${i}-0`},{id:`n${i}-1`}],stComboTimings:[{stNodeIndex:0,arrivalTime:0,departureTime:20},{stNodeIndex:1,arrivalTime:600,departureTime:620}]});
  trains.push({id:`t${i}`,routeId:`r${i}`});points.push([`h${i}`,i*.2,0,'A'],[`w${i}`,i*.2+.1,0,'A']);pops.push([`p${i}`,1,i*2,i*2+1,0,3600,25000,25000,64000]);
 }
 const request={crossDemand:{schemaVersion:1,tileId:'A',points,pops,gateways:['local'],popFields:['id','mass','homeIndex','workIndex','gatewayIndex','drivingSeconds','drivingDistance','homeDepartureTime','workDepartureTime']},networkProfiles:{A:createNetworkProfile({tileId:'A',stations,routes,trains})},gatewayCatalog:{},fare:2};
 const frames=[];let calls=0;const fare=(_routes,lookup)=>{assert.ok(lookup.size>=2);calls++;return{total:2,revenueByRoute:{}}};
 await helper({kind:'cross-mode-share',inputFile:true,quoteFares:true,fareStations:'manager-fare-stations-v1'},new TextEncoder().encode(JSON.stringify(request,processingReplacer)),fare,null,frames);
 const batches=frames.filter(f=>f.type==='fare-requests');assert.ok(batches.length>1);
 assert.ok(batches.every(batch=>batch.total===calls),'each fare window reports the complete native quote denominator');
 assert.deepEqual(frames.filter(f=>f.type==='progress'&&f.phase==='allocation').map(f=>f.completed),[0,1]);
 const sent=frames.flatMap(f=>f.stations??[]).map(([id])=>id);
 assert.equal(sent.length,new Set(sent).size,'station tables must not repeat with every quote batch');
 assert.ok(calls>64);
});
test('separate cross-demand helper asks the game for authoritative fare attribution',async()=>{
 const request={crossDemand:{schemaVersion:1,tileId:'A',points:[['h',0,0,'A'],['w',.1,0,'A']],gateways:['local'],pops:[['p',100,0,1,0]]},
  networkProfiles:{A:createNetworkProfile({tileId:'A',stations:[0,1,2].map(i=>({id:'s'+i,coords:[i*.05,0],stNodeIds:['n'+i],nearbyStations:[],buildType:'constructed'})),routes:[{id:'r',stNodes:[0,1,2].map(i=>({id:'n'+i}))}],trains:[{id:'train',routeId:'r'}]})},gatewayCatalog:{},fare:2};
 let calls=0;
 const fare=()=>{calls++;return {total:7.35,revenueByRoute:{r:7.35}}};
 const expected=calculateCrossTileModeShares({...request,journeyFare:fare}); calls=0;
 const actual=await helper({kind:'cross-mode-share',inputFile:true,quoteFares:true},new TextEncoder().encode(JSON.stringify(request,processingReplacer)),fare);
 const {routingStats:a,...actualOutput}=actual,{routingStats:b,...expectedOutput}=expected;
 assert.deepEqual(actualOutput,expectedOutput);
 assert.ok(calls>0);
});
test('large results stream in bounded pieces and revive collections',async()=>{
 const value={rows:Array.from({length:5000},(_,i)=>({i,text:'x'.repeat(50)})),map:new Map(Array.from({length:5000},(_,i)=>['s'+i,{routes:new Set(['r']),text:'x'.repeat(50)}])),set:new Set(Array.from({length:5000},(_,i)=>'r'+i+'x'.repeat(50)))};
 value.map.set('large-array',Array.from({length:8000},(_,i)=>({i,text:'x'.repeat(600)})));
 const frames=[];await emitProcessingValue(value,frame=>frames.push(frame));
 frames.push({type:'complete',version:'manager-processing-helper-v1'});
 assert.ok(frames.length>50);
 assert.ok(frames.every(frame=>JSON.stringify(frame,processingReplacer).length<132000));
 const body=frames.map(frame=>JSON.stringify(frame,processingReplacer)+'\n').join('');
 assert.deepEqual(await readManagerDemandResponse(new Response(body)),value);
 await assert.rejects(readManagerDemandResponse(new Response(body.slice(0,body.lastIndexOf('{"type":"complete"')))),/before completion/);
 await assert.rejects(readManagerDemandResponse(new Response('{"type":"open","path":[]}\n{"type":"value","path":["__proto__"],"value":{}}\n')),/Invalid/);
});

test('receiving a buffered demand stream gives gameplay tasks time before completion',async()=>{
 const frames=[{type:'open',path:[],array:true}];
 for(let i=0;i<4000;i++)frames.push({type:'items',path:[],start:i*64,items:Array.from({length:64},(_,j)=>({id:i*64+j,text:'x'.repeat(80)}))});
 frames.push({type:'complete',version:'manager-processing-helper-v1'});
 const response=new Response(frames.map(frame=>JSON.stringify(frame)+'\n').join(''));
 let advanced=false;setTimeout(()=>{advanced=true},0);
 const result=await readManagerDemandResponse(response);
 assert.equal(advanced,true,'an already-buffered stream must not monopolize the renderer');
 assert.equal(result.length,256000);
});

test('renderer pipelines four fare replies and propagates asynchronous reply failures',async()=>{
 const frames=[{type:'fare-stations',stations:[['s',{id:'s',coords:[0,0]}]]},
  ...Array.from({length:12},(_,sequence)=>({type:'fare-requests',sequence,requests:[{key:String(sequence),stationRoutes:[]}]})),
  {type:'value',path:[],value:{ok:true}},{type:'complete',version:'manager-processing-helper-v1'}];
 const response=()=>new Response(frames.map(frame=>JSON.stringify(frame)+'\n').join(''));
 let active=0,peak=0,release=[];
 const result=await readManagerDemandResponse(response(),{quoteFares:()=>({total:2,revenueByRoute:{}}),reply:async()=>{
  active++;peak=Math.max(peak,active);
  await new Promise(resolve=>{release.push(resolve);if(release.length===4){const group=release;release=[];for(const done of group)done();}});
  active--;
 }});
 assert.deepEqual(result,{ok:true});assert.equal(peak,4);assert.equal(active,0);
 await assert.rejects(readManagerDemandResponse(response(),{quoteFares:()=>({total:2}),reply:async()=>{throw Error('quote channel failed')}}),/quote channel failed/);
});
test('a failed fare reply interrupts a response that is still waiting for the manager', async () => {
 const frames = [{ type: 'fare-stations', stations: [] },
  { type: 'fare-requests', sequence: 0, requests: [{ key: 'k', stationRoutes: [] }] }];
 let cancelled = false;
 const response = new Response(new ReadableStream({ start(controller) {
  controller.enqueue(new TextEncoder().encode(frames.map(v => JSON.stringify(v)+'\n').join('')));
 }, cancel() { cancelled = true; } }));
 await assert.rejects(readManagerDemandResponse(response, { quoteFares: () => ({ total: 2 }),
  reply: async () => { await new Promise(resolve => setTimeout(resolve, 10)); throw Error('fare transport stalled'); } }),
 /fare transport stalled/);
 assert.equal(cancelled, true);
});

test('manager selection precedes renderer memory admission and never falls back on failure',async()=>{
 let local=0,external=0;
 const service=createOffMainThreadNativeDemandEvaluator({workerSource:'x',WorkerClass:class{constructor(){local++}},
  readMemory:()=>{throw Error('renderer must not admit this work')},
  managerProcessing:{settings:async()=>({demandEnabled:true}),evaluateNative:async()=>{external++;throw Error('helper unavailable')}}});
 await assert.rejects(service.evaluate(()=>{throw Error('giant string must not be built')},input()),/helper unavailable/);
 assert.equal(local,0);assert.equal(external,1);service.dispose();
});
test('live demand streams scalar rows without native commutes or a whole JSON string',async()=>{
 const data={points:new Map(demand.points.map(row=>[row.id,{...row,building:{large:'unused'}}])),
 popsMap:new Map(demand.pops.map(row=>[row.id,{...row,commute:{large:'unused'}}]))};
 let body='';for await(const chunk of nativeSaveJsonChunks(compactManagerDemand(data)))body+=new TextDecoder().decode(chunk);
 assert.deepEqual(JSON.parse(body),demand);
});
test('settings default off, retain explicit choice during outage and packaged demand avoids fetch',async()=>{
 let enabled=false,offline=false,sourceCalls=0;const routes=[];
 const frames='{"type":"value","path":[],"value":{"profile":{},"diskCache":"hit"}}\n{"type":"complete","version":"manager-processing-helper-v1"}\n';
 const client=createManagerProcessing({baseUrl:'http://127.0.0.1:8799',fetchFn:async(url,options)=>{
  const route=url.pathname;routes.push(route);
  if(route.endsWith('/settings')){if(offline)throw Error('offline');return Response.json({version:'manager-processing-v1',demandEnabled:enabled,savesEnabled:enabled,stationNamingEnabled:false})}
  if(route.endsWith('/begin'))return Response.json({id:'a'.repeat(32)});
  if(route.endsWith('/run'))return new Response(frames);
  return Response.json({});
 }});
 assert.equal((await client.settings()).demandEnabled,false);
 enabled=true;await client.settings({fresh:true});offline=true;
 assert.equal((await client.settings({fresh:true})).demandEnabled,true);
 await client.evaluateNative(()=>{sourceCalls++;throw Error('unused')},input(),{packagedTileId:'A'});
 assert.equal(sourceCalls,0);assert.ok(!routes.some(route=>/\/chunk\/\d+$/.test(route) && !route.includes('/context/')));
 client.dispose();await assert.rejects(client.settings(),/disposed/);
});

for(const packaged of [false,true])test(`native demand streams oversized calculation input separately from demand (packaged=${packaged})`,async()=>{
 let begin;const context=[],data=[];
 const request={...input(),capacityBudget:{reservations:Array.from({length:160000},(_,i)=>['41a94ca5-d356-4bf5-9305-5392708347ee',20497.778,i,70])},
  collection:new Map([['routes',new Set(['r'])]])};
 assert.ok(Buffer.byteLength(JSON.stringify(request,processingReplacer))>8*1024*1024);
 const expected=await helper({kind:'native-demand',input:request,cacheMode:'assignments'},new TextEncoder().encode(JSON.stringify(demand)));
 const client=createManagerProcessing({baseUrl:'http://127.0.0.1:8799',fetchFn:async(url,options)=>{
  if(url.pathname.endsWith('/begin')){
   assert.ok(Buffer.byteLength(options.body)<1024,'the begin request must contain only bounded job metadata');
   begin=JSON.parse(options.body);return Response.json({id:'c'.repeat(32)});
  }
  if(url.pathname.includes('/chunk/')){
   assert.ok(options.body.byteLength<=1024*1024);
   (url.pathname.includes('/context/')?context:data).push(new TextDecoder().decode(options.body));
  }
  if(url.pathname.endsWith('/run')){
   assert.deepEqual(JSON.parse(context.join('')),JSON.parse(JSON.stringify(request,processingReplacer)));
   assert.equal(begin.input.tileId,request.tileId);assert.equal(begin.contextFile,true);
   if(packaged)assert.equal(data.length,0);else assert.deepEqual(JSON.parse(data.join('')),demand);
   const actual=await helper(begin,new TextEncoder().encode(JSON.stringify(demand)),null,context.join(''));
   return new Response(JSON.stringify({type:'assignments',assignments:actual.assignments})+'\n'+JSON.stringify({type:'value',path:[],value:actual},processingReplacer)+'\n'+JSON.stringify({type:'complete',version:'manager-processing-helper-v1'})+'\n');
  }
  return Response.json({});
 }});
 try{
  const actual=await client.evaluateNative(()=>{assert.equal(packaged,false);return nativeSaveJsonChunks(demand)},request,{packagedTileId:packaged?'A':null});
  assert.deepEqual(actual.profile,expected.profile);assert.deepEqual(actual.assignments,expected.assignments);
  assert.ok(context.length>8);
 }finally{client.dispose()}
});


test('cross demand uploads bounded JSON pieces with collection semantics and small metadata',async()=>{
 let begin,parts=[];
 const frames='{"type":"value","path":[],"value":{"ok":true}}\n{"type":"complete","version":"manager-processing-helper-v1"}\n';
 const client=createManagerProcessing({baseUrl:'http://127.0.0.1:8799',fetchFn:async(url,options)=>{
  if(url.pathname.endsWith('/begin')){begin=JSON.parse(options.body);return Response.json({id:'b'.repeat(32)})}
  if(url.pathname.includes('/chunk/')){assert.ok(options.body.length<1024*1024);parts.push(new TextDecoder().decode(options.body));}
  if(url.pathname.endsWith('/run'))return new Response(frames);
  return Response.json({});
 }});
 const large={crossDemand:{pops:Array.from({length:12000},(_,i)=>[i,1,0,1,'x'.repeat(50)])},networkProfiles:new Map([['A',{routes:new Set(['r'])}]])};
 await client.evaluateCross(large);
 assert.equal(begin.input,undefined);assert.equal(begin.inputFile,true);assert.ok(JSON.stringify(begin).length<500);
 assert.ok(parts.length>5);
 assert.deepEqual(JSON.parse(parts.join('')),JSON.parse(JSON.stringify(large,processingReplacer)));
 client.dispose();
});

test('large native assignment batches obey response bounds without losing rows',async()=>{
 const rows=Array.from({length:128},(_,i)=>({id:i,path:'x'.repeat(35000)})),frames=[];
 await emitProcessingAssignments(rows,frame=>frames.push(frame));
 assert.ok(frames.length>1);assert.deepEqual(frames.flatMap(frame=>frame.assignments),rows);
 assert.ok(frames.every(frame=>JSON.stringify(frame).length<132000));
});
