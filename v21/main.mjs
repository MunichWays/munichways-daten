// Builds MunichWays_V21.geojson and Hauptstrecken.geojson, see README.md.
//   node main.mjs                       Google Sheet, Drive and Geofabrik (needs secret.json)
//   node main.mjs --werte values.json --zuordnungen mappings.json --osm map.osm.pbf
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {buildRoutes, buildV21} from './build_v21.mjs';
import {downloadOsm} from './download_osm.mjs';
import {ENTRY_SHEETS, readEntries, readRoutes, ROUTE_SHEET} from './entries.mjs';
import {loadMappingFiles, loadSheets, signIn} from './google.mjs';
import {resolveWays} from './mappings.mjs';
import {lengthOf, matchCourses, nearCourses} from './match_routes.mjs';
import {readWays} from './osm_ways.mjs';

const SPREADSHEET_ID = '1PZ_4oEh7ycMILtyvlzan2lax4qjPPQeQLvmxTJbDpds';
const MAPPING_FOLDER_ID = '1bbPddqZ4heiq5Zpg0CAGedItJ3b_s6OW';
// Far fewer means that something was read incompletely. Then nothing may be published.
const MIN_ENTRIES = 3500;

const {values: options} = parseArgs({options: {
    werte: {type: 'string'}, zuordnungen: {type: 'string'},
    osm: {type: 'string', default: 'map.osm.pbf'}, ausgabe: {type: 'string', default: '../data'},
}});
const json = async (path) => JSON.parse(await readFile(path, 'utf8'));
const here = (path) => new URL(path, import.meta.url);

const token = options.werte && options.zuordnungen ? undefined : await signIn(await json('secret.json'));
const sheets = options.werte ? await json(options.werte)
    : await loadSheets(SPREADSHEET_ID, [...ENTRY_SHEETS, ROUTE_SHEET], token);
const routes = readRoutes(sheets[ROUTE_SHEET]);
const {entries, problems, skipped} = readEntries(sheets, routes);
console.log(`${entries.length} entries for V21, ${skipped} entries outside Munich and without network left out.`);

const files = options.zuordnungen ? await json(options.zuordnungen) : await loadMappingFiles(MAPPING_FOLDER_ID, token);
const waysByEntry = resolveWays(files, new Map(entries.map(({id, properties}) => [id, properties.munichways_id])));
console.log(`${files.length} mapping files, ${waysByEntry.size} of these entries have a mapping.`);

if (!existsSync(options.osm)) await downloadOsm(options.osm);
const courses = await json(here('hauptstrecken_verlauf.json'));
const {ways, highways} = await readWays(options.osm, new Set([...waysByEntry.values()].flat()), nearCourses(courses));
const {geojson, report} = buildV21({entries, waysByEntry, ways});
if (geojson.features.length < MIN_ENTRIES) {
    throw new Error(`Only ${geojson.features.length} entries, expected at least ${MIN_ENTRIES}. Nothing written.`);
}
const preferred = {};
for (const {properties} of geojson.features) for (const name of properties.munichways_strecken_ist ?? []) {
    preferred[name] ??= new Set();
    properties.osm_ids.forEach(id => preferred[name].add(id));
}
const matched = matchCourses({courses, ways, highways, preferred, fixed: (await json(here('hauptstrecken_feste_wege.json'))).flatMap(({wege}) => wege)});
const mainRoutes = buildRoutes(routes, matched);
// Longer pieces without a way: the course was changed in OSM and needs a look.
const routesWithoutWay = Object.fromEntries(Object.entries(matched)
    .map(([name, parts]) => [name, Math.round(parts.filter(({id}) => id === null).reduce((sum, {coordinates}) => sum + lengthOf(coordinates), 0))])
    .filter(([, metres]) => metres > 0));

await mkdir(options.ausgabe, {recursive: true});
const sha256 = {};
for (const [name, content] of [['MunichWays_V21.geojson', geojson], ['Hauptstrecken.geojson', mainRoutes]]) {
    const text = JSON.stringify(content);
    sha256[name] = createHash('sha256').update(text).digest('hex');
    await writeFile(`${options.ausgabe}/${name}`, text);
    console.log(`${name}: ${content.features.length} features, ${(Buffer.byteLength(text) / 1e6).toFixed(1)} MB`);
}
const {missingWays, entriesWithoutExistingWay, ...counts} = report;
await writeFile(`${options.ausgabe}/MunichWays_V21.report.json`, JSON.stringify({
    createdAt: new Date().toISOString(), sha256, ...counts, entriesOutsideScope: skipped,
    problems, metresWithoutWay: routesWithoutWay, entriesWithoutExistingWay, missingWays,
}, null, 2));
console.log(JSON.stringify(counts));
console.log(`Metres of main routes without an OSM way: ${JSON.stringify(routesWithoutWay)}`);
for (const problem of problems.slice(0, 20)) console.warn(`WARNUNG ${problem}`);
console.log(`${problems.length} problems in the sheet, ${Object.keys(missingWays).length} entries with ways that no longer exist (see report).`);
