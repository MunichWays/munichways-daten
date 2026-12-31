import osmRead from 'osm-read';

const parse = (filePath, handlers) => new Promise((resolve, reject) => {
    osmRead.parse({filePath, ...handlers, endDocument: resolve, error: reject});
});

/** Reads the current geometry of the given ways: Map way id → [[lon, lat], …]. */
export async function readWays(filePath, wayIds) {
    const refs = new Map(), nodes = new Map();
    await parse(filePath, {way: ({id, nodeRefs}) => {
        if (!wayIds.has(Number(id))) return;
        refs.set(Number(id), nodeRefs);
        for (const ref of nodeRefs) nodes.set(ref, undefined);
    }});
    await parse(filePath, {node: ({id, lon, lat}) => {
        if (nodes.has(id)) nodes.set(id, [lon, lat]);
    }});
    return new Map([...refs].map(([id, nodeRefs]) => [id, nodeRefs.map(ref => nodes.get(ref)).filter(Boolean)]));
}
