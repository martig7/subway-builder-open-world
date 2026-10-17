import test from 'node:test';import assert from 'node:assert/strict';
import {installNativeDemandSubscriptionGuard,NATIVE_DEMAND_SUBSCRIPTION_VERSION} from '../src/runtime/native-demand-subscription-guard.js';
function fixture(){let value={hoveredPoint:null,startPoint:null,zoom:12,selectedDemandPointIds:new Set(),clearDemandPointSelection(){}};
 const subscriptions=[],subscribe=()=>{};const native=(sub,get,server)=>{subscriptions.push({sub,get,server});return get()};const React={useSyncExternalStore:native};
 const options={React,supported:()=>true};const guard=installNativeDemandSubscriptionGuard(options);
 return{React,guard,native,options,subscriptions,subscribe,mount:()=>React.useSyncExternalStore(subscribe,()=>value,()=>value),set(patch){value={...value,...patch}},value:()=>value};}
test('demand selection reads ignore pointer updates while a separate construction hook still observes every cursor',()=>{
 const f=fixture(),demand=f.mount(),selected=demand.selectedDemandPointIds,clear=demand.clearDemandPointSelection;
 const construction=f.mount();void construction.hoveredPoint;void construction.startPoint;
 let previous=construction;
 for(let i=0;i<100;i++){f.set({hoveredPoint:{coords:[i,i]},zoom:i});assert.equal(f.subscriptions[0].get(),demand);const next=f.subscriptions[1].get();assert.notEqual(next,previous);void next.hoveredPoint;previous=next;}
 f.set({selectedDemandPointIds:new Set(['home'])});const changed=f.subscriptions[0].get();assert.notEqual(changed,demand);assert.equal(changed.selectedDemandPointIds.has('home'),true);assert.equal(changed.clearDemandPointSelection,clear);assert.equal(selected.size,0,'old render snapshots must stay immutable');
 f.guard.dispose();assert.equal(f.React.useSyncExternalStore,f.native);
});
test('data snapshots and full-object consumers keep native updates and keys',()=>{
 const f=fixture(),full=f.mount();assert.deepEqual({...full},f.value());f.set({zoom:14});assert.notEqual(f.subscriptions[0].get(),full);
 let demand={popsMap:new Map()};const data=f.React.useSyncExternalStore(f.subscribe,()=>demand);assert.equal(data,demand);
 demand={popsMap:new Map([['pop',{size:2}]])};assert.equal(f.subscriptions[1].get(),demand);f.guard.dispose();
});
test('unrecognized builds pass through; hot reload restores the prior hook before replacing both controller and wrapper',()=>{
 const f=fixture();f.guard.dispose();assert.equal(installNativeDemandSubscriptionGuard({...f.options,supported:()=>false}),null);
 let cleaned=0;const oldWrapper=()=>{};f.React.useSyncExternalStore=oldWrapper;
 Object.defineProperty(f.React,'__openWorldDemandSubscription__',{configurable:true,value:{version:'previous',wrapper:oldWrapper,dispose(){cleaned++;f.React.useSyncExternalStore=f.native}}});
 const fresh=installNativeDemandSubscriptionGuard(f.options);assert.equal(cleaned,1);assert.notEqual(f.React.useSyncExternalStore,oldWrapper);assert.equal(fresh.version,NATIVE_DEMAND_SUBSCRIPTION_VERSION);assert.equal(installNativeDemandSubscriptionGuard(f.options),fresh);
 fresh.setEnabled(()=>false);assert.equal(f.mount(),f.value());fresh.dispose();assert.equal(f.React.useSyncExternalStore,f.native);
});
