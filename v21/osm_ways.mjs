import osmRead from 'osm-read';
import {usableHighway} from './match_routes.mjs';

const parse = (filePath, handlers) => new Promise((resolve, reject) => {
    osmRead.parse({filePath, ...handlers, endDocument: resolve, error: reject});
});

/**
 * Reads the current geometry of the given ways, and of every road and path near the main routes.
 * Returns ways: Map way id → [[lon, lat], …] and highways: Map way id → usableHighway().
 */
export async function readWays(filePath, wayIds, isNear = () => false) {
    const refs = new Map(), nodes = new Map(), highways = new Map();
    await parse(filePath, {node: ({id, lon, lat}) => {
        if (isNear([lon, lat])) nodes.set(id, [lon, lat]);
    }});
    await parse(filePath, {way: ({id, nodeRefs, tags}) => {
        const highway = nodeRefs.some(ref => nodes.has(ref)) ? usableHighway(tags) : undefined;
        if (!highway && !wayIds.has(Number(id))) return;
        if (highway) highways.set(Number(id), highway);
        refs.set(Number(id), nodeRefs);
    }});
    const missing = new Set([...refs.values()].flat().filter(ref => !nodes.has(ref)));
    await parse(filePath, {node: ({id, lon, lat}) => {
        if (missing.has(id)) nodes.set(id, [lon, lat]);
    }});
    return {highways, ways: new Map([...refs].map(([id, nodeRefs]) => [id, nodeRefs.map(ref => nodes.get(ref)).filter(Boolean)]))};
}
