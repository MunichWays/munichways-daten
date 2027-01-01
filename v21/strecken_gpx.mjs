// Builds one GPX file per Hauptstrecke with the routing of RadlNavi, see README.md.
//   node strecken_gpx.mjs ../data/Hauptstrecken.geojson ../gpx [folder with the files of the last run]
// The file has one track for every program and the turn instructions for RadlNavi and the app.
import {existsSync} from 'node:fs';
import {copyFile, mkdir, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const API = process.env.RADLNAVI_API || 'https://munichways-radlnavi-api-melvpv5saa-ey.a.run.app';
const KX = 74300, KY = 111200; // metres per degree around Munich
const TOLERANCE = 40;          // metres; the cycleway on the other side of a wide road is still the course
const WORTH = 50;              // metres that one more stop has to save
const JOIN = 20;               // parts that end this close belong together
const MAX_STOPS = 50;          // limit of RadlNavi and the app
const MAX_OFF_SHARE = 0.1;     // one-way streets force the route aside here and there, more is an error

const metres = (a, b) => Math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY);
const sum = numbers => numbers.reduce((total, n) => total + n, 0);

/** File name and name in the link of RadlNavi: isartalbahnweg-sauerlach. */
export function routeSlug(name) {
    return name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** The parts of a Hauptstrecke as a graph. Gaps between parts are edges marked as gap. */
export function courseGraph(lines) {
    const points = new Map(), edges = new Map();
    const connect = (a, b, gap) => {
        for (const [from, to] of [[a, b], [b, a]]) {
            points.set(String(from), from);
            if (!edges.has(String(from))) edges.set(String(from), new Map());
            edges.get(String(from)).set(String(to), {length: metres(a, b), gap});
        }
    };
    for (const line of lines) for (let i = 1; i < line.length; i++) connect(line[i - 1], line[i], false);
    for (;;) {
        const part = new Map();
        let parts = 0;
        for (const start of points.keys()) {
            if (part.has(start)) continue;
            const open = [start];
            while (open.length) {
                const key = open.pop();
                if (part.has(key)) continue;
                part.set(key, parts);
                open.push(...edges.get(key).keys());
            }
            parts++;
        }
        if (parts === 1) return {points, edges};
        // Always the smallest gap first.
        let best = {length: Infinity};
        const all = [...points];
        for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
            if (part.get(all[i][0]) === part.get(all[j][0])) continue;
            const length = metres(all[i][1], all[j][1]);
            if (length < best.length) best = {length, a: all[i][1], b: all[j][1]};
        }
        connect(best.a, best.b, best.length > JOIN);
    }
}

/** Shortest way along the course through all stations: [{point, gap}], gap = no course up to this point. */
export function coursePath({points, edges}, stations) {
    const nearest = station => [...points.values()].reduce((best, p) => metres(p, station) < metres(best, station) ? p : best);
    const stops = stations.map(nearest);
    const path = [{point: stops[0], gap: false}];
    const at = [0];
    for (let i = 1; i < stops.length; i++) {
        const done = new Map(), target = String(stops[i]);
        const open = new Map([[String(stops[i - 1]), {length: 0}]]);
        while (!done.has(target)) {
            let key, entry = {length: Infinity};
            for (const [k, e] of open) if (e.length < entry.length) [key, entry] = [k, e];
            if (!key) throw new Error('course is not connected');
            open.delete(key);
            done.set(key, entry);
            for (const [next, edge] of edges.get(key)) {
                const length = entry.length + edge.length;
                if (!done.has(next) && length < (open.get(next)?.length ?? Infinity)) open.set(next, {length, from: key, gap: edge.gap});
            }
        }
        const leg = [];
        for (let key = target; done.get(key).from; key = done.get(key).from) leg.unshift({point: points.get(key), gap: done.get(key).gap});
        path.push(...leg);
        at.push(path.length - 1);
    }
    return {path, at};
}

/** A point every 5 m. */
function dense(path, step = 5) {
    const result = [path[0]];
    for (let i = 1; i < path.length; i++) {
        const a = path[i - 1].point, b = path[i].point, n = Math.max(1, Math.ceil(metres(a, b) / step));
        for (let k = 1; k <= n; k++) result.push({...path[i], point: [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n], end: k === n ? i : undefined});
    }
    return result;
}

/** Answers quickly whether a point is close to one of the given points. */
function nearIndex(points) {
    const cells = new Map(), cell = ([x, y]) => [Math.floor(x * KX / TOLERANCE), Math.floor(y * KY / TOLERANCE)];
    for (const p of points) { const key = String(cell(p)); if (cells.has(key)) cells.get(key).push(p); else cells.set(key, [p]); }
    return p => {
        const [x, y] = cell(p);
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
            if (cells.get(`${x + i},${y + j}`)?.some(q => metres(p, q) <= TOLERANCE)) return true;
        return false;
    };
}

/** Stretches [from, to] of at least 20 m where test is true. */
function stretches(items, test) {
    const result = [];
    items.forEach((item, i) => {
        if (!test(item)) return;
        const last = result.at(-1);
        if (last && i - last[1] <= 4) last[1] = i; else result.push([i, i]);
    });
    return result.filter(([from, to]) => to - from >= 4);
}

export async function fetchRoute(points, {fetchImpl = fetch, wait = ms => new Promise(done => setTimeout(done, ms))} = {}) {
    const url = `${API}/route/v1/bike/${points.map(p => p.map(v => v.toFixed(6)).join(',')).join(';')}`
        + '?variant=standard&steps=true&overview=full&geometries=geojson&annotations=nodes,distance&alternatives=false&continue_straight=default&junction_guidance=true';
    for (let attempt = 1; ; attempt++) {
        try {
            const response = await fetchImpl(url, {headers: {'X-Junction-Guidance-Version': '3'}, signal: AbortSignal.timeout(60_000)});
            if (!response.ok) throw new Error(`routing returned HTTP ${response.status}`);
            const answer = await response.json();
            if (answer.code !== 'Ok' || !answer.routes?.[0]) throw new Error('routing found no route');
            return answer;
        } catch (error) {
            if (attempt === 3) throw error;
            await wait(attempt * 5000);
        }
    }
}

/** Adds as few stops as possible until the routing follows the course. */
export async function routeAlongCourse(lines, stations, route = fetchRoute) {
    const {path, at} = coursePath(courseGraph(lines), stations);
    const course = dense(path);
    const courseMetres = sum(path.slice(1).map((p, i) => metres(path[i].point, p.point)));
    const fixed = at.map(i => i === 0 ? 0 : course.findIndex(p => p.end === i));
    const onNetwork = nearIndex(denseLines(lines));
    const inGap = nearIndexOfGaps(course);
    const attempt = async extra => {
        const stops = [...fixed.slice(0, -1), ...extra].sort((a, b) => a - b).concat(fixed.at(-1));
        const answer = await route(stops.map(i => course[i].point));
        const way = dense(answer.routes[0].geometry.coordinates.map(point => ({point})));
        const near = nearIndex(way.map(p => p.point));
        // Beside the course, and the pieces of the course left out. In a gap any way is right.
        const off = stretches(way, p => !onNetwork(p.point) && !inGap(p.point));
        const left = stretches(course, p => !p.gap && !near(p.point));
        const offMetres = 5 * sum(off.map(([from, to]) => to - from));
        // A stop on a cycleway of the other direction costs a detour, so the length counts as well.
        const leftMetres = 5 * sum(left.map(([from, to]) => to - from));
        const cost = offMetres + leftMetres + Math.max(0, answer.routes[0].distance - courseMetres) + WORTH * extra.length;
        return {answer, stops, way, off, left, offMetres, cost};
    };
    let extra = [], best = await attempt(extra);
    const longest = pieces => [...pieces].sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]));
    const without = stop => extra.filter(i => i !== stop);
    // Tries several sets of stops at once and keeps the best one if it is better.
    const improve = async candidates => {
        const sets = candidates.filter(set => new Set([...fixed, ...set]).size === fixed.length + set.length);
        const results = await Promise.all(sets.map(attempt));
        const i = results.reduce((top, result, k) => top < 0 || result.cost < results[top].cost ? k : top, -1);
        const better = i >= 0 && results[i].cost < best.cost;
        if (better) { extra = sets[i]; best = results[i]; }
        return {better, sets, results};
    };
    const addStop = async () => {
        // The longest missing piece first: a stop in its middle or a quarter further on or back.
        for (const [from, to] of longest(best.left)) {
            let {better, sets, results} = await improve([0.5, 0.25, 0.75].map(share => [...extra, Math.round(from + (to - from) * share)]));
            // A stop may lead the routing astray before it. Up to three more stops may put that right.
            for (let depth = 0; depth < 3 && !better; depth++) {
                const more = sets.flatMap((set, i) => {
                    if (!results[i].left.length || set.length + fixed.length >= MAX_STOPS) return [];
                    const [start, end] = longest(results[i].left)[0];
                    return [[...set, Math.round((start + end) / 2)]];
                });
                if (!more.length) break;
                ({better, sets, results} = await improve(more));
            }
            if (better) return true;
        }
        return false;
    };
    const limit = fixed.length + 30;
    while (best.off.length && best.stops.length < limit && await addStop());
    // Leave out stops that became superfluous, move those that cost a detour.
    for (const stop of [...extra]) {
        const {better} = await improve([without(stop)]);
        if (!better) await improve([-60, -20, 20, 60].map(shift => stop + shift).filter(i => i > 0 && i < course.length - 1).map(i => [...without(stop), i]));
    }
    return {...best, fixed, course, courseMetres, gapMetres: 5 * course.filter(p => p.gap).length};
}

function denseLines(lines) {
    return lines.flatMap(line => dense(line.map(point => ({point}))).map(p => p.point));
}

/** Around a gap the routing chooses the way itself: everything between the two ends, with some room. */
function nearIndexOfGaps(course) {
    const circles = [];
    stretches(course, p => p.gap).forEach(([from, to]) => {
        const a = course[Math.max(0, from - 1)].point, b = course[to].point;
        circles.push({centre: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], radius: metres(a, b) * 0.75});
    });
    return p => circles.some(({centre, radius}) => metres(p, centre) <= radius);
}

const streetAt = (legs, i) => legs[i]?.steps.find(step => step.name)?.name || legs[i - 1]?.steps.findLast(step => step.name)?.name;

/** The route as RadlNavi writes it, see munichways-radlnavi/frontend/src/routeTransfer.ts. */
export function createTransfer(name, {answer, stops, fixed, course}, stationNames, createdAt) {
    const route = answer.routes[0];
    const plan = stops.map((index, i) => {
        const station = i === stops.length - 1 ? stationNames.length - 1 : fixed.slice(0, -1).indexOf(index);
        return {name: stationNames[station] ?? streetAt(route.legs, i) ?? `Zwischenziel ${i}`,
            coordinates: course[index].point.map(v => Number(v.toFixed(6)))};
    });
    return {version: 1, provider: 'radlnavi', variant: 'standard', name, createdAt, plan,
        response: {code: 'Ok', routes: [route], waypoints: answer.waypoints}};
}

const xml = text => text.replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'}[c]));

export function toGpx(transfer) {
    const track = transfer.response.routes[0].geometry.coordinates.map(([lon, lat]) => `<trkpt lat="${lat}" lon="${lon}"/>`).join('');
    return '<?xml version="1.0" encoding="UTF-8"?>\n'
        + '<gpx version="1.1" creator="MunichWays RadlNavi" xmlns="http://www.topografix.com/GPX/1/1" xmlns:mw="https://www.munichways.de/gpx/1">'
        + `<metadata><name>${xml(transfer.name)}</name></metadata><trk><name>${xml(transfer.name)}</name><trkseg>${track}</trkseg></trk>`
        + `<extensions><mw:route>${xml(JSON.stringify(transfer))}</mw:route></extensions></gpx>`;
}

const withoutDate = gpx => gpx.replace(/&quot;createdAt&quot;:&quot;[^&]*&quot;/, '');

/** Writes all files. A route that fails keeps its last file, so one problem never removes a published file. */
export async function buildAll({features, stations, folder, before, route = fetchRoute, now = new Date().toISOString(), log = console.log}) {
    await mkdir(folder, {recursive: true});
    const problems = [], names = features.map(f => f.properties.name);
    for (const name of Object.keys(stations)) if (!names.includes(name)) problems.push(`${name}: steht in strecken_gpx.json, ist aber keine Hauptstrecke mehr`);
    const one = async ({properties: {name}, geometry}) => {
        const file = `${routeSlug(name)}.gpx`, old = before && existsSync(`${before}/${file}`) ? `${before}/${file}` : null;
        try {
            if (!stations[name]) throw new Error('Start und Ziel fehlen in strecken_gpx.json');
            const points = stations[name].map(([, lat, lon]) => [lon, lat]);
            const result = await routeAlongCourse(geometry.coordinates, points, route);
            const {distance, duration} = result.answer.routes[0];
            log(`${name}: ${(distance / 1000).toFixed(1)} km, ${Math.round(duration / 60)} min, ${result.stops.length - 2} Zwischenziele, `
                + `${result.offMetres} m neben der Strecke, ${5 * sum(result.left.map(([from, to]) => to - from))} m ausgelassen, ${result.gapMetres} m Lücke, Verlauf ${(result.courseMetres / 1000).toFixed(1)} km`);
            if (process.env.GPX_DEBUG) for (const [from, to] of result.off) log(`   ${name} ${5 * (to - from)} m bei ${result.way[Math.round((from + to) / 2)].point.slice().reverse().map(v => v.toFixed(5))}`);
            if (result.offMetres > distance * MAX_OFF_SHARE) throw new Error(`Routing weicht ${result.offMetres} m vom Verlauf ab`);
            const gpx = toGpx(createTransfer(name, result, stations[name].map(([label]) => label), now));
            // Unchanged apart from the date: keep the old file, so that no new release is needed.
            if (old && withoutDate(await readFile(old, 'utf8')) === withoutDate(gpx)) await copyFile(old, `${folder}/${file}`);
            else await writeFile(`${folder}/${file}`, gpx);
        } catch (error) {
            problems.push(`${name}: ${error.message}${old ? ', letzte Datei bleibt' : ', keine Datei'}`);
            if (old) await copyFile(old, `${folder}/${file}`);
        }
    };
    // Three at a time are enough load for the routing service.
    const queue = [...features];
    await Promise.all([0, 1, 2].map(async () => { while (queue.length) await one(queue.shift()); }));
    // Files of routes that no longer exist or were renamed.
    const current = new Set(names.map(name => `${routeSlug(name)}.gpx`));
    for (const file of await readdir(folder)) if (file.endsWith('.gpx') && !current.has(file)) await rm(`${folder}/${file}`);
    return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [, , source, folder, before] = process.argv;
    if (!source || !folder) throw new Error('node strecken_gpx.mjs Hauptstrecken.geojson folder [folder of the last run]');
    const {features} = JSON.parse(await readFile(source, 'utf8'));
    const stations = JSON.parse(await readFile(new URL('strecken_gpx.json', import.meta.url), 'utf8'));
    const problems = await buildAll({features, stations, folder, before});
    for (const problem of problems) console.warn(`::warning::GPX ${problem}`);
    console.log(`${features.length} Strecken, ${problems.length} Hinweise.`);
}
