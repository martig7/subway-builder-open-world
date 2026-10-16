import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeHandoffSnapshot, ownNativeHandoffSnapshot } from '../src/runtime/native-handoff-snapshot.js';
test('unknown native captures are detached exactly once and owned captures are reused',()=>{
 const live={data:{tracks:[{id:'t',coords:[[0,0],[1,1]]}]}};
 const snapshot=nativeHandoffSnapshot(live);
 assert.notEqual(snapshot,live);assert.equal(nativeHandoffSnapshot(snapshot),snapshot);
 live.data.tracks[0].coords[0][0]=99;
 assert.equal(snapshot.data.tracks[0].coords[0][0],0);
 const owned=ownNativeHandoffSnapshot(structuredClone(snapshot));
 assert.equal(nativeHandoffSnapshot(owned),owned);
});
