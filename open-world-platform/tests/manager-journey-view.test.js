import test from 'node:test';
import assert from 'node:assert/strict';
import { createManagerJourneyView } from '../src/runtime/manager-journey-view.js';
const settle = () => new Promise(resolve => setImmediate(resolve));
test('native map iteration stays compact while inspected populations hydrate in a bounded view', async () => {
  const rows = Array.from({length: 100},(_,i)=>({id:String(i),commutes:{homeToWork:{transitPaths:['full-'+i]}}}));
  const compact = new Map(rows.map(row=>[row.id,{id:row.id,commutes:{homeToWork:{transitPaths:[]}}}]));
  let notifications=0;
  const view=createManagerJourneyView({popsMap:compact,journeys:{id:'one',read:async({ids})=>ids.map(id=>rows[Number(id)])},
    isCurrent:()=>true,notify:()=>notifications++,limit:2,pendingLimit:2});
  assert.deepEqual([...view.map.values()], [...compact.values()]);
  for(let i=0;i<100;i++)view.map.get(String(i));
  assert.equal(view.snapshot().requests,0,'population list/count reads do not request geometry');
  assert.equal(view.map.get('0'),view.map.get('0'),'native effects see stable row identity');
  for(let i=0;i<100;i++)void view.map.get(String(i)).lastCommute.transitPaths;
  assert.equal(view.snapshot().pending,2);
  await settle(); await settle();
  assert.equal(notifications,2);
  assert.deepEqual(view.map.get('0').lastCommute.transitPaths,['full-0']);
  void view.map.get('2').lastCommute.transitPaths; await settle(); await settle();
  assert.equal(view.snapshot().cached,2);
  assert.deepEqual([...view.map.values()], [...compact.values()],'native saving does not retain hydrated paths');
  view.dispose(); assert.equal(view.snapshot().cached,0);
});
test('stale manager detail responses cannot publish into another tile or save',async()=>{
  let finish,current=true,notifications=0;
  const view=createManagerJourneyView({popsMap:new Map([['p',{id:'p',commutes:{homeToWork:{transitPaths:[]}}}]]),isCurrent:()=>current,
    journeys:{read:()=>new Promise(resolve=>{finish=resolve})},notify:()=>notifications++});
  void view.map.get('p').lastCommute.transitPaths;await settle();current=false;
  finish([{id:'p',commutes:{homeToWork:{transitPaths:['stale']}}}]);await settle();
  assert.equal(notifications,0);assert.equal(view.snapshot().cached,0);view.dispose();
});
