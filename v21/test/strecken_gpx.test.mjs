import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildAll, courseGraph, coursePath, createTransfer, fetchRoute, routeAlongCourse, routeSlug, toGpx} from '../strecken_gpx.mjs';

// A course around a corner, 1 km east and 1 km north. Without a stop the routing cuts the corner.
const A = [11.5, 48.1], CORNER = [11.51346, 48.1], B = [11.51346, 48.109];
const COURSE = [[A, CORNER], [CORNER, B]];
const metres = (a, b) => Math.hypot((a[0] - b[0]) * 74300, (a[1] - b[1]) * 111200);
const answerFor = points => {
    const legs = [];
    for (let i = 1; i < points.length; i++) {
        const coordinates = [points[i - 1], points[i]], length = metres(...coordinates);
        legs.push({distance: length, duration: length / 5, steps: [
            {name: `Straße ${i}`, distance: length, duration: length / 5, mode: 'cycling', maneuver: {type: 'depart', location: points[i - 1]}, geometry: {type: 'LineString', coordinates}},
            {name: '', distance: 0, duration: 0, mode: 'cycling', maneuver: {type: 'arrive', location: points[i]}, geometry: {type: 'LineString', coordinates: [points[i], points[i]]}}]});
    }
    const distance = legs.reduce((sum, leg) => sum + leg.distance, 0);
    return {code: 'Ok', waypoints: points.map(location => ({location})), routes: [{distance, duration: distance / 5, legs, geometry: {type: 'LineString', coordinates: points}}]};
};
// Straight line between stops on the same side of the corner, otherwise diagonally.
const routing = async points => answerFor(points);
const feature = (name, coordinates = COURSE) => ({properties: {name}, geometry: {coordinates}});
const stations = {Ostring: [['Start & Anfang', A[1], A[0]], ['Ziel', B[1], B[0]]]};

test('makes plain file names', () => {
    assert.equal(routeSlug('Blutenburgstraße-Fürstenrieder'), 'blutenburgstrasse-fuerstenrieder');
    assert.equal(routeSlug('Michael-Hälsig-Route'), 'michael-haelsig-route');
});

test('bridges gaps and marks them', () => {
    const far = [[11.52, 48.109], [11.53, 48.109]];
    const {path} = coursePath(courseGraph([...COURSE, far]), [A, far[1]]);
    assert.deepEqual(path.map(p => p.gap), [false, false, false, true, false]);
});

test('adds stops until the route follows the course, and no more than needed', async () => {
    const result = await routeAlongCourse(COURSE, [A, B], routing);
    assert.ok(result.offMetres < 250, `${result.offMetres} m beside the course`);
    assert.ok(result.stops.length >= 3 && result.stops.length <= 6, `${result.stops.length} stops`);
    const straight = await routeAlongCourse([[A, CORNER]], [A, CORNER], routing);
    assert.equal(straight.stops.length, 2);
});

test('writes one track and the same route for RadlNavi', async () => {
    const result = await routeAlongCourse([[A, CORNER]], [A, CORNER], routing);
    const gpx = toGpx(createTransfer('Isar & Brücke', result, ['Start', 'Ziel'], '2027-01-01T00:00:00Z'));
    assert.equal(gpx.match(/<trkseg>/g).length, 1);
    assert.match(gpx, /<name>Isar &amp; Brücke<\/name>/);
    const transfer = JSON.parse(gpx.match(/<mw:route>(.*)<\/mw:route>/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
    assert.deepEqual(transfer.plan, [{name: 'Start', coordinates: A}, {name: 'Ziel', coordinates: CORNER}]);
    const track = [...gpx.matchAll(/<trkpt lat="([^"]+)" lon="([^"]+)"/g)].map(m => [Number(m[2]), Number(m[1])]);
    assert.deepEqual(track, transfer.response.routes[0].geometry.coordinates);
});

test('keeps the last file when nothing changed or the routing fails', async t => {
    const folder = await mkdtemp(join(tmpdir(), 'gpx-'));
    t.after(() => rm(folder, {recursive: true, force: true}));
    const run = (to, options) => buildAll({features: [feature('Ostring', [[A, CORNER]])], stations: {Ostring: [['Start', A[1], A[0]], ['Ziel', CORNER[1], CORNER[0]]]},
        folder: join(folder, to), route: routing, log: () => {}, ...options});
    const read = at => readFile(join(folder, at, 'ostring.gpx'), 'utf8');
    assert.deepEqual(await run('1', {now: '2027-01-01T00:00:00Z'}), []);
    assert.deepEqual(await run('2', {now: '2027-01-08T00:00:00Z', before: join(folder, '1')}), []);
    assert.equal(await read('2'), await read('1'));
    const broken = async () => { throw new Error('kaputt'); };
    assert.match((await run('3', {before: join(folder, '1'), route: broken}))[0], /kaputt, letzte Datei bleibt/);
    assert.equal(await read('3'), await read('1'));
    assert.match((await run('4', {route: broken}))[0], /keine Datei/);
    await writeFile(join(folder, '4', 'alter-name.gpx'), 'alt');
    await run('4', {route: broken});
    assert.deepEqual(await readdir(join(folder, '4')), []);
});

test('reports a route far from its course and a route without start and destination', async t => {
    const folder = await mkdtemp(join(tmpdir(), 'gpx-'));
    t.after(() => rm(folder, {recursive: true, force: true}));
    const detour = async () => answerFor([A, [11.5, 48.12], B]);
    const problems = await buildAll({features: [feature('Ostring'), feature('Neu')], stations: {...stations, Alt: []}, folder, route: detour, log: () => {}});
    assert.equal(problems.length, 3);
    assert.ok(problems.some(p => /^Ostring: Routing weicht/.test(p)) && problems.some(p => /^Neu: Start und Ziel fehlen/.test(p)) && problems.some(p => /^Alt: /.test(p)));
});

test('asks the routing again after an error', async () => {
    let calls = 0;
    const answer = await fetchRoute([A, B], {wait: async () => {}, fetchImpl: async () => ++calls < 3 ? new Response('', {status: 503}) : Response.json(answerFor([A, B]))});
    assert.equal(calls, 3);
    assert.equal(answer.code, 'Ok');
});

test('every Hauptstrecke has a start and a destination', async () => {
    const json = async name => JSON.parse(await readFile(new URL(`../${name}.json`, import.meta.url), 'utf8'));
    assert.deepEqual(Object.keys(await json('strecken_gpx')).sort(), Object.keys(await json('hauptstrecken_verlauf')).sort());
});
