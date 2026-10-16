import { mkdir, writeFile, rename, rm, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';

export const MANAGER_JOURNEY_RESULTS_VERSION = 'manager-journey-results-v1';

// Disposable, immutable result generations. The manifest is published last;
// neither a partial job nor a later native-cache replacement can change a handle.
export async function createManagerJourneyResults(cacheRoot, scope) {
  const id = randomUUID().replaceAll('-', ''), directory = path.join(cacheRoot, 'journeys', id);
  await mkdir(directory, { recursive: true });
  // Abandoned renderer generations are disposable. Retain the eight newest
  // results; normal retirement releases its exact handle immediately.
  const generations = await Promise.all((await readdir(path.dirname(directory))).filter(name => /^[a-f0-9]{32}$/.test(name))
    .map(async name => ({ name, at: (await stat(path.join(path.dirname(directory), name))).mtimeMs })));
  for (const old of generations.filter(g => g.name !== id).sort((a, b) => b.at - a.at).slice(7))
    await rm(path.join(path.dirname(directory), old.name), { recursive: true, force: true });
  const manifest = { version: MANAGER_JOURNEY_RESULTS_VERSION, id, scope, count: 0, chunks: 0,
    bytes: 0, indices: Object.create(null), coordinates: Object.create(null) };
  let committed = false;
  return {
    async append(rows) {
      const index = manifest.chunks++, bytes = gzipSync(JSON.stringify(rows));
      manifest.bytes += bytes.length;
      if (manifest.bytes > 256 * 1024 * 1024 || index >= 4096) throw Error('Manager journey result exceeds its bound');
      await writeFile(path.join(directory, index + '.gz'), bytes);
      for (const row of rows) {
        if (Object.hasOwn(manifest.indices, String(row.id))) throw Error('Duplicate manager journey population');
        manifest.indices[String(row.id)] = index; manifest.count++;
        for (const [direction, commute] of Object.entries(row.commutes)) {
          const segments = commute.transitPaths?.[0]?.segments;
          if (segments?.length) manifest.coordinates[JSON.stringify([segments[0].fromStopCoords, segments.at(-1).toStopCoords])]
            = { index, id: row.id, direction };
        }
      }
      return rows.map(row => ({ ...row, commutes: Object.fromEntries(Object.entries(row.commutes)
        .map(([direction, { transitPaths, ...summary }]) => [direction, { ...summary, transitPaths: [] }])) }));
    },
    async commit(profile) {
      manifest.scope.evaluationKey = profile.evaluationKey;
      const text = JSON.stringify(manifest);
      if (Buffer.byteLength(text) > 32 * 1024 * 1024) throw Error('Manager journey index exceeds its bound');
      await writeFile(path.join(directory, 'manifest.tmp'), text);
      await rename(path.join(directory, 'manifest.tmp'), path.join(directory, 'manifest.json'));
      committed = true;
      return { version: manifest.version, id, scope: manifest.scope, count: manifest.count, chunks: manifest.chunks };
    },
    async dispose() { if (!committed) await rm(directory, { recursive: true, force: true }); },
  };
}
