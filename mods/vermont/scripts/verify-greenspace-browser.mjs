// Manually verify the released bundle with the game's MapLibre and existing server.
// Args: <game maplibre-gl-*.js> <playwright/index.mjs> <optional screenshot.png>
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
const [maplibrePath, playwrightPath, screenshot] = process.argv.slice(2);
const { chromium } = await import(pathToFileURL(playwrightPath));
const original = await readFile(maplibrePath, 'utf8');
// The game's ESM vendor imports one Rollup helper from the application entry.
// Supply that helper in the test page without starting the rest of the game.
const library = original.replace(/^import .*getDefaultExportFromCjs.*;\r?\n/,
  "function getDefaultExportFromCjs(x) { return x && x.__esModule && Object.prototype.hasOwnProperty.call(x, 'default') ? x.default : x; }\n");
assert.notEqual(library, original);
const bundle = await readFile(new URL('../dist/index.js', import.meta.url));
const health = await fetch('http://127.0.0.1:8799/_health');
assert.equal(health.headers.get('x-pmtiles-server-version'), 'native-pmtiles-directory-v4');
assert.ok((await health.json()).tileIds.includes('NEC_CP01_RP04'));
const server = createServer((req, res) => {
  res.setHeader('Content-Type', req.url === '/' ? 'text/html' : 'text/javascript');
  res.end(req.url === '/maplibre.js' ? library : req.url === '/vermont.js' ? bundle
    : '<html><body style="margin:0"><div id="map" style="width:1000px;height:800px"></div><script type="module">import {m} from "/maplibre.js";window.maplibregl=m;</script></body></html>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(() => !!window.maplibregl);
  await page.evaluate(async () => {
    window.testErrors = [];
    window.testStyle = () => ({ version: 8, sources: { 'general-tiles': { type: 'vector',
      tiles: ['http://127.0.0.1:8799/NEC_CP01_RP04/{z}/{x}/{y}.mvt'], maxzoom: 15 } }, layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#dedbcf' } },
      { id: 'water', type: 'fill', source: 'general-tiles', 'source-layer': 'water', paint: { 'fill-color': '#80b8d8' } },
      ...['large', 'small'].map(size => ({ id: `parks-${size}`, type: 'fill-extrusion', source: 'general-tiles',
        'source-layer': 'parks', filter: [size === 'large' ? '>=' : '<', ['get', 'area'], 100000],
        paint: { 'fill-extrusion-color': '#117733', 'fill-extrusion-height': 0, 'fill-extrusion-base': 0, 'fill-extrusion-opacity': .8 } })),
    ] });
    window.testMap = new maplibregl.Map({ container: 'map', center: [-73.2121, 44.4759], zoom: 12,
      preserveDrawingBuffer: true, attributionControl: false, style: testStyle() });
    testMap.on('error', event => testErrors.push(event.error?.message ?? String(event.error)));
    await new Promise(resolve => testMap.once('load', resolve));
    window.testCities = [];
    window.SubwayBuilderAPI = {
      registerCity: city => testCities.push(city), cities: { setCityDataFiles() {} },
      utils: { getCities: () => testCities, getMap: () => testMap, getCityCode: () => 'VERMONT' },
      map: { setTileURLOverride() {}, setDefaultLayerVisibility() {} },
      hooks: Object.fromEntries(['onMapReady', 'onCityLoad', 'onGameEnd'].map(name => [name, () => () => {}])),
    };
  });
  await page.addScriptTag({ url: '/vermont.js' });
  await page.waitForFunction(() => testMap.isStyleLoaded() && testMap.queryRenderedFeatures({ layers: ['parks-large'] }).length > 0);
  const parks = await page.evaluate(() => ({
    count: testMap.queryRenderedFeatures({ layers: ['parks-large'] }).length,
    sourceLayer: testMap.getLayer('parks-large').sourceLayer,
    kinds: [...new Set(testMap.queryRenderedFeatures({ layers: ['parks-large'] }).map(feature => feature.properties.kind))],
  }));
  assert.equal(parks.sourceLayer, 'landuse'); assert.deepEqual(parks.kinds, ['park']);
  await page.evaluate(() => testMap.jumpTo({ center: [-72.86491818, 44.42372045], zoom: 9 }));
  await page.waitForFunction(() => testMap.isStyleLoaded() && testMap.queryRenderedFeatures({ layers: ['open-world-vegetation'] }).length > 0);
  const vegetation = await page.evaluate(() => ({ count: testMap.queryRenderedFeatures({ layers: ['open-world-vegetation'] }).length,
    diagnostics: testMap.__standaloneMapStyle }));
  if (screenshot) await page.screenshot({ path: screenshot });
  await page.evaluate(() => testMap.setPaintProperty('parks-large', 'fill-extrusion-color', '#558822'));
  await page.waitForFunction(() => testMap.getPaintProperty('open-world-vegetation', 'fill-color') === '#558822');
  await page.evaluate(() => testMap.setStyle(testStyle(), { diff: false }));
  await page.waitForFunction(() => testMap.isStyleLoaded() && testMap.getLayer('parks-large')?.sourceLayer === 'landuse'
    && testMap.queryRenderedFeatures({ layers: ['open-world-vegetation'] }).length > 0);
  const stableStyleUpdates = await page.evaluate(async () => {
    await new Promise(resolve => setTimeout(resolve, 100));
    let count = 0; const record = () => count++;
    testMap.on('styledata', record);
    await new Promise(resolve => setTimeout(resolve, 300));
    testMap.off('styledata', record);
    return count;
  });
  assert.equal(stableStyleUpdates, 0, 'stable rendering must not loop over style updates');
  assert.deepEqual(await page.evaluate(() => testErrors), []);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ parks, vegetation, themeAndStyleRecovery: true, stableStyleUpdates }, null, 2));
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
