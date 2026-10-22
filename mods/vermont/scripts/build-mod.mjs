import path from 'node:path';
import { buildStandaloneMapMod } from '../../../open-world-platform/src/mod-builder/build-standalone-map-mod.js';

const modRoot = path.resolve(import.meta.dirname, '..');
const result = await buildStandaloneMapMod({ repositoryRoot: path.resolve(modRoot, '..', '..'), modRoot });
console.log(`Built Vermont: ${result.archivePath}`);
