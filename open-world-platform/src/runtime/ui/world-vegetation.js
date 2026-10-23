import { createOffMainThreadJsonDecoder } from '../embedded-tile-package-adapter.js';
export {
  WORLD_VEGETATION_VERSION, WORLD_VEGETATION_SOURCE, WORLD_VEGETATION_LAYER,
  WORLD_VEGETATION_ATTRIBUTION, ensureWorldVegetation, releaseWorldVegetation,
} from './vegetation-layer.js';

export function createWorldVegetationLoader(base64) {
  if (!base64) return null;
  let loaded;
  return () => loaded ??= (async () => {
    const decoder = createOffMainThreadJsonDecoder();
    try {
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      const data = await decoder.decode(bytes, { gzip: true });
      if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features) || !data.features.length) {
        throw new Error('Invalid world vegetation artifact');
      }
      return data;
    } finally { decoder.dispose(); }
  })();
}
