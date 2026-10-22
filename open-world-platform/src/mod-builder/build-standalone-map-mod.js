import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { releaseZip } from './release-zip.js';
import { STANDALONE_MAP_VERSION } from '../runtime/register-standalone-map.js';

export async function buildStandaloneMapMod({ repositoryRoot, modRoot }) {
  const { build } = await import('esbuild');
  const manifest = JSON.parse(await readFile(path.join(modRoot, 'manifest.json'), 'utf8'));
  const selection = JSON.parse(await readFile(path.join(modRoot, 'map.json'), 'utf8'));
  if (!/^[a-z0-9.-]+$/.test(manifest.id) || manifest.main !== 'index.js') throw new Error('Invalid standalone map manifest');
  if (!/^[a-z0-9-]+$/.test(selection.sourceWorld)) throw new Error('Invalid source World');
  const worldRoot = path.join(repositoryRoot, 'worlds', selection.sourceWorld);
  const definition = JSON.parse(await readFile(path.join(worldRoot, 'world.json'), 'utf8'));
  const catalog = JSON.parse(await readFile(path.join(worldRoot, definition.tileViews.catalog), 'utf8'));
  const tile = catalog.tiles.find(candidate => candidate.id === selection.sourceTileId && candidate.status === 'selected');
  if (!tile || tile.column !== selection.column || tile.row !== selection.row) throw new Error('Requested grid cell does not match the source tile');
  const map = {
    code: selection.cityCode, name: selection.name, description: manifest.description,
    population: selection.population, initialViewState: tile.initialViewState ?? tile.initialView,
    minZoom: selection.minZoom, maxZoom: catalog.maxZoom ?? 15,
    sourceTileId: tile.id, basemapRevision: definition.map.basemapRevision,
    tileBase: `http://127.0.0.1:${definition.runtime.tileServerPort}`,
  };
  const platformRoot = path.resolve(import.meta.dirname, '..', '..');
  const built = await build({ bundle: true, format: 'iife', platform: 'browser', target: 'es2022',
    legalComments: 'none', write: false, metafile: true, stdin: {
      contents: `import { registerStandaloneMap } from './src/runtime/register-standalone-map.js';
try {
  const registration = registerStandaloneMap(globalThis.SubwayBuilderAPI, ${JSON.stringify(map)});
  console.info('[${selection.name}]', ${JSON.stringify(selection.buildMarker)}, registration);
} catch (error) {
  console.error('[${selection.name}] map registration failed', error);
  globalThis.SubwayBuilderAPI?.ui?.showNotification?.(String(error.message ?? error), 'error', ${JSON.stringify(selection.name)});
}`,
      resolveDir: platformRoot, sourcefile: 'standalone-map-entry.js', loader: 'js',
    } });
  const inputs = Object.keys(built.metafile.inputs);
  if (inputs.some(file => !file.endsWith('register-standalone-map.js') && !file.endsWith('standalone-map-entry.js'))) {
    throw new Error('Standalone map unexpectedly includes additional runtime modules');
  }
  const bundle = Buffer.from(built.outputFiles[0].contents);
  for (const marker of [STANDALONE_MAP_VERSION, selection.buildMarker]) {
    if (!marker || !bundle.includes(Buffer.from(marker))) throw new Error('Missing standalone map build marker');
  }
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
  const readme = await readFile(path.join(modRoot, 'README.txt'));
  const distPath = path.join(modRoot, 'dist');
  await mkdir(distPath, { recursive: true });
  for (const [name, bytes] of [['manifest.json', manifestBytes], ['index.js', bundle], ['README.txt', readme]]) {
    await writeFile(path.join(distPath, name), bytes);
  }
  const archivePath = path.join(distPath, `vermont-map-${manifest.version}.zip`);
  await writeFile(archivePath, releaseZip([['manifest.json', manifestBytes], ['index.js', bundle], ['README.txt', readme]]));
  return { distPath, archivePath, inputs, map };
}
