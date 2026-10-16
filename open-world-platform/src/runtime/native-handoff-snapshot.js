import { shareNativeSaveReferences } from './native-save-reference-sharing.js';

export const NATIVE_HANDOFF_COPY_VERSION = 'native-handoff-owned-snapshot-v1';
const owned = new WeakSet();

// Only the capturing adapter can register an already detached snapshot. Unknown
// adapters still get the defensive copy required by exact load verification.
export function ownNativeHandoffSnapshot(snapshot) { owned.add(snapshot); return snapshot; }
export function nativeHandoffSnapshot(snapshot) {
  return owned.has(snapshot) ? snapshot : ownNativeHandoffSnapshot(structuredClone(shareNativeSaveReferences(snapshot)));
}
