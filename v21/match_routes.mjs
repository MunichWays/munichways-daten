// Puts the agreed course of a Hauptstrecke onto today's OSM ways. The stored courses
// are simplified lines up to 15 m beside the road; the result follows the road exactly
// and names the way of every part. Pure functions: same input, same output.

const STEP = 10;            // metres between two sample points of a course
export const REACH = 25;    // metres around the course in which ways are considered
const CELL = 50;
const JOIN = 90;            // metres of a gap at a junction that is closed
const METRES = 111195;      // per degree of latitude
const scale = [METRES * Math.cos(48.13 * Math.PI / 180), METRES];
const toMetres = ([longitude, latitude]) => [longitude * scale[0], latitude * scale[1]];
const toDegrees = ([x, y]) => [x / scale[0], y / scale[1]];
const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const between = (a, b, t) => [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];

// Costs of the most likely sequence of ways (Viterbi).
const COST = {perMetre: 0.25, direction: 10, otherEntry: 1, otherEntryDrawn: 4, noCycling: 3, besideCycleway: 4, unmatched: 16, connected: 1, jump: 6};
// Second pass: leave ways without class:bicycle where a rated one lies beside them, and take the
// better rated one of carriageway and cycleway (worse: per 10 m and rating level). Keep everything else.
const DETOUR = {unrated: 7, leaveRated: 3, worse: 3, jump: 18};
const PARALLEL = 0.95;

function samples(line) {
    const points = [];
    for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]], length = distance(a, b);
        if (!length) continue;
        const count = Math.ceil(length / STEP), direction = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
        // The very ends count as well, otherwise every line would lose some metres.
        if (i === 1) points.push({point: a, direction});
        for (let k = 0; k < count; k++) points.push({point: between(a, b, (k + 0.5) / count), direction});
        if (i === line.length - 1) points.push({point: b, direction});
    }
    return points;
}

/** Joins the unordered pieces of a course, closest ends first, and closes rings. Lines in metres. */
export function joinLines(lines) {
    const chains = new Set(lines.filter(line => line.length > 1).map(line => [...line]));
    const last = line => line[line.length - 1];
    for (;;) {
        let best;
        const list = [...chains];
        list.forEach((a, i) => list.slice(i + 1).forEach(b => {
            for (const [endA, pointA] of [[0, a[0]], [1, last(a)]]) for (const [endB, pointB] of [[0, b[0]], [1, last(b)]]) {
                const gap = distance(pointA, pointB);
                if (gap <= JOIN && (!best || gap < best.gap)) best = {gap, a, b, endA, endB};
            }
        }));
        if (!best) break;
        const {a, b, endA, endB} = best;
        chains.delete(a);
        chains.delete(b);
        chains.add([...endA ? a : a.reverse(), ...endB ? b.reverse() : b]);
    }
    return [...chains].map(line => {
        const length = line.reduce((sum, point, i) => i ? sum + distance(line[i - 1], point) : 0, 0);
        const gap = distance(line[0], last(line));
        return gap > 0 && gap <= JOIN && length > 20 * JOIN ? [...line, line[0]] : line;
    });
}

/** Tells quickly whether a position is within REACH of one of the courses. */
export function nearCourses(courses) {
    const cells = new Set();
    const cell = ([x, y], dx = 0, dy = 0) => `${Math.floor(x / CELL) + dx},${Math.floor(y / CELL) + dy}`;
    for (const lines of Object.values(courses)) for (const line of joinLines(lines.map(line => line.map(toMetres)))) for (const {point} of samples(line)) {
        for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) cells.add(cell(point, dx, dy));
    }
    return position => cells.has(cell(toMetres(position)));
}

/**
 * May the way be part of a cycling route at all, and is cycling allowed on it?
 * separate: a carriageway whose cycleway is a way of its own. The course belongs on that
 * cycleway, because entries and ratings are there as well.
 * unrated: has no class:bicycle. If a rated way lies beside it, the course belongs there.
 * level: 0 black to 3 green from class:bicycle. Carriageway and cycleway side by side: the better
 * one counts, if cycling is allowed there (example Friedenheimer Straße).
 */
export function usableHighway(tags = {}) {
    if (!tags.highway || /^(motorway|motorway_link|trunk|trunk_link|construction|proposed|platform|elevator|corridor|bus_stop|raceway)$/.test(tags.highway)) return undefined;
    const allowed = /^(yes|designated|permissive|official|destination)$/.test(tags.bicycle ?? '');
    const cycling = allowed || !(tags.bicycle === 'no' || (!tags.bicycle && /^(no|private)$/.test(tags.access ?? '')) || /^(footway|steps|pedestrian)$/.test(tags.highway));
    const separate = tags.bicycle === 'use_sidepath'
        || ['cycleway', 'cycleway:both', 'cycleway:left', 'cycleway:right'].some(key => tags[key] === 'separate');
    const level = {'-3': 0, '-2': 0, '-1': 1, 1: 2, 2: 3, 3: 3}[tags['class:bicycle']];
    return {cycling, separate, unrated: !tags['class:bicycle'], level,
        carriageway: !/^(cycleway|path|footway|pedestrian|track|bridleway|steps)$/.test(tags.highway),
        // Beside a compulsory cycleway the carriageway is no choice.
        choice: cycling && level !== undefined && tags.bicycle !== 'use_sidepath'};
}

function wayIndex(ways, highways) {
    const lines = new Map(), grid = new Map();
    for (const [id, coordinates] of [...ways].sort(([a], [b]) => a - b)) {
        if (!highways.has(id) || coordinates.length < 2) continue;
        const line = coordinates.map(toMetres), at = [0];
        for (let i = 1; i < line.length; i++) at.push(at[i - 1] + distance(line[i - 1], line[i]));
        lines.set(id, {id, line, at, coordinates, nodes: new Map(coordinates.map((c, i) => [c.join(), at[i]]))});
        for (let i = 1; i < line.length; i++) {
            const [a, b] = [line[i - 1], line[i]];
            for (let x = Math.floor(Math.min(a[0], b[0]) / CELL); x <= Math.floor(Math.max(a[0], b[0]) / CELL); x++) {
                for (let y = Math.floor(Math.min(a[1], b[1]) / CELL); y <= Math.floor(Math.max(a[1], b[1]) / CELL); y++) {
                    const key = `${x},${y}`;
                    if (!grid.has(key)) grid.set(key, []);
                    grid.get(key).push([id, i]);
                }
            }
        }
    }
    return {lines, grid};
}

function candidates({lines, grid}, {point, direction}, highways, preferred) {
    const best = new Map(), seen = new Set();
    let nearest = Infinity;
    for (let x = Math.floor((point[0] - REACH) / CELL); x <= Math.floor((point[0] + REACH) / CELL); x++) {
        for (let y = Math.floor((point[1] - REACH) / CELL); y <= Math.floor((point[1] + REACH) / CELL); y++) {
            for (const [id, i] of grid.get(`${x},${y}`) ?? []) {
                if (seen.has(`${id},${i}`)) continue;
                seen.add(`${id},${i}`);
                const {line, at} = lines.get(id), [a, b] = [line[i - 1], line[i]], length = distance(a, b);
                if (!length) continue;
                const along = Math.max(0, Math.min(length, ((point[0] - a[0]) * (b[0] - a[0]) + (point[1] - a[1]) * (b[1] - a[1])) / length));
                const place = between(a, b, along / length), off = distance(point, place);
                if (off > REACH) continue;
                const parallel = Math.abs((direction[0] * (b[0] - a[0]) + direction[1] * (b[1] - a[1])) / length);
                const cost = off * COST.perMetre + (1 - parallel) * COST.direction
                    + (highways.get(id).cycling ? 0 : COST.noCycling) + (highways.get(id).separate ? COST.besideCycleway : 0);
                nearest = Math.min(nearest, off);
                if (!best.has(id) || cost < best.get(id).cost) best.set(id, {id, cost, place, at: at[i - 1] + along, parallel});
            }
        }
    }
    // A course from the routing lies exactly on its way. An older, drawn one runs beside the
    // road; there the ways listed in the entries of the route tell which side is meant.
    const other = nearest < 1 ? COST.otherEntry : COST.otherEntryDrawn;
    for (const option of best.values()) if (!preferred.has(option.id)) option.cost += other;
    return [...best.values(), {id: null, cost: COST.unmatched}];
}

/** Position on both ways of the node they share, closest to where the course changes over. */
function sharedNode(a, atA, b, atB) {
    let best;
    for (const [key, onA] of a.nodes) {
        const onB = b.nodes.get(key);
        if (onB === undefined) continue;
        const off = Math.abs(onA - atA) + Math.abs(onB - atB);
        if (!best || off < best.off) best = {off, onA, onB};
    }
    return best;
}

const isClosed = ({coordinates}) => coordinates[0].join() === coordinates[coordinates.length - 1].join();

function pointAt({line, at, coordinates}, position) {
    const i = Math.max(1, at.findIndex(value => value >= position)), length = at[i] - at[i - 1];
    if (position === at[i]) return coordinates[i];
    if (position === at[i - 1] || !length) return coordinates[i - 1];
    return toDegrees(between(line[i - 1], line[i], (position - at[i - 1]) / length));
}

function section(way, from, to) {
    const {at, coordinates} = way, total = at[at.length - 1];
    const straight = (start, end) => {
        const inner = coordinates.filter((_, i) => at[i] > Math.min(start, end) && at[i] < Math.max(start, end));
        return [pointAt(way, start), ...start <= end ? inner : inner.reverse(), pointAt(way, end)];
    };
    // Around a roundabout the short side is meant.
    if (isClosed(way) && Math.abs(to - from) > total / 2) {
        return from < to ? [...straight(from, 0), ...straight(total, to).slice(1)] : [...straight(from, total), ...straight(0, to).slice(1)];
    }
    return straight(from, to);
}

/** Most likely way at every sample point: [{id, at}]. first: result of the first pass, see DETOUR. */
function mostLikely(points, index, highways, preferred, first) {
    const unrated = id => id === null || highways.get(id).unrated;
    const steps = [];
    points.forEach((point, k) => {
        const previous = steps[steps.length - 1];
        const options = candidates(index, point, highways, preferred);
        if (first) for (const option of options) {
            if (unrated(option.id)) option.cost += DETOUR.unrated;
            const {carriageway, choice, level, separate} = highways.get(option.id) ?? {};
            if (!choice || option.parallel < PARALLEL) {
                if (option.id !== first[k].id && !unrated(first[k].id)) option.cost += DETOUR.leaveRated;
                continue;
            }
            const beside = options.map(other => ({...highways.get(other.id), parallel: other.parallel}))
                .filter(other => other.choice && other.parallel >= PARALLEL && other.carriageway !== carriageway).map(other => other.level);
            const better = beside.length && level > Math.max(...beside);
            if (beside.length) option.cost += DETOUR.worse * Math.max(0, Math.max(...beside) - level);
            if (better && separate) option.cost -= COST.besideCycleway;
            if (!better && option.id !== first[k].id && !unrated(first[k].id)) option.cost += DETOUR.leaveRated;
        }
        const jump = (from, to) => {
            if (!first || (first[k - 1].id === from.id && first[k].id === to.id)) return COST.jump;
            return DETOUR.jump * (from.place && to.place ? Math.max(1, distance(from.place, to.place) / (4 * STEP)) : 1);
        };
        for (const option of options) {
            if (!previous) { option.total = option.cost; continue; }
            option.total = Infinity;
            previous.forEach((before, i) => {
                let change = 0;
                if (before.id !== option.id) {
                    const node = before.id !== null && option.id !== null
                        && sharedNode(index.lines.get(before.id), before.at, index.lines.get(option.id), option.at);
                    change = node && node.off < 3 * STEP ? COST.connected : jump(before, option);
                }
                const total = before.total + change + option.cost;
                if (total < option.total) Object.assign(option, {total, before: i});
            });
        }
        steps.push(options);
    });
    if (!steps.length) return [];
    const chosen = [];
    let at = steps[steps.length - 1].reduce((best, option, i, all) => option.total < all[best].total ? i : best, 0);
    for (let i = steps.length - 1; i >= 0; i--) { chosen.unshift(steps[i][at]); at = steps[i][at].before; }
    return chosen;
}

function matchLine(line, index, highways, preferred) {
    const points = samples(line);
    const first = mostLikely(points, index, highways, preferred);
    const chosen = mostLikely(points, index, highways, preferred, first);

    const runs = [];
    chosen.forEach(({id, at: position}, i) => {
        const run = runs[runs.length - 1];
        if (run?.id === id) Object.assign(run, {to: position, last: i, min: Math.min(run.min, position), max: Math.max(run.max, position)});
        else runs.push({id, from: position, to: position, min: position, max: position, first: i, last: i});
    });
    runs.forEach((run, i) => {
        const next = runs[i + 1];
        if (!next || run.id === null || next.id === null) return;
        const node = sharedNode(index.lines.get(run.id), run.to, index.lines.get(next.id), next.from);
        if (node && node.off < 6 * STEP) { run.to = node.onA; next.from = node.onB; }
    });
    const parts = [];
    let end;
    for (const {id, from, to, min, max, first, last} of runs) {
        const way = index.lines.get(id);
        const coordinates = id === null ? points.slice(first, last + 1).map(({point}) => toDegrees(point))
            : from === to ? [pointAt(way, from)] : section(way, from, to);
        // The agreed course has no gaps: a part begins where the one before it ends.
        if (end && end.join() !== coordinates[0].join()) coordinates.unshift(end);
        end = coordinates[coordinates.length - 1];
        if (coordinates.length > 1) parts.push({id, coordinates});
        // Out and back on the same way: the part beyond the two ends belongs to the course too.
        if (id === null || isClosed(way)) continue;
        const [low, high] = [Math.min(from, to), Math.max(from, to)];
        if (low - min > STEP) parts.push({id, coordinates: section(way, min, low)});
        if (max - high > STEP) parts.push({id, coordinates: section(way, high, max)});
    }
    return parts;
}

/**
 * courses: {name: [[[lon, lat], …], …]}, ways: Map way id → [[lon, lat], …], highways: Map way id → usableHighway(),
 * preferred: {name: Set of way ids} from the entries of the route,
 * fixed: way ids agreed by hand, the rules about cycleways and ratings do not move a course away from them.
 * Returns {name: [{id, coordinates}]}; id is null where no way lies under the course.
 */
export function matchCourses({courses, ways, highways, preferred = {}, fixed = []}) {
    const roads = new Map(highways);
    for (const id of fixed) if (roads.has(id)) roads.set(id, {cycling: true, separate: false, unrated: false});
    const index = wayIndex(ways, roads);
    return Object.fromEntries(Object.entries(courses).map(([name, lines]) =>
        [name, joinLines(lines.map(line => line.map(toMetres))).flatMap(line => matchLine(line, index, roads, new Set([...preferred[name] ?? [], ...fixed])))]));
}

export const lengthOf = coordinates => coordinates.map(toMetres).reduce((sum, point, i, all) => i ? sum + distance(all[i - 1], point) : 0, 0);
