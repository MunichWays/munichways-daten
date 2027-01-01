// Which OSM ways belong to which entry. Same rules as munichways_id.mjs in the
// masterliste repository: only the unique_id inside a MunichWays_ID counts,
// because the district and the route number around it can change.

/** "LHM-West.BA21_12912_RV04" → "12912", otherwise undefined. */
export function uniqueId(munichWaysId) {
    return String(munichWaysId ?? '').match(/_(\d{5,})(?=_|$)/)?.[1];
}

const newestFirst = (a, b) => String(b.modifiedTime ?? '').localeCompare(String(a.modifiedTime ?? ''));

/**
 * files: [{name, modifiedTime, content: FeatureCollection}], currentIds: Map unique_id → today's MunichWays_ID.
 * With several mappings for one entry the one carrying today's MunichWays_ID wins, otherwise the newest.
 * Returns Map unique_id → [OSM way id]; a deliberately empty mapping yields [].
 */
export function resolveWays(files, currentIds) {
    const candidates = new Map();
    for (const {name, modifiedTime, content} of files) {
        const features = (content?.features ?? []).filter(Boolean);
        const byId = new Map();
        for (const {properties} of features) {
            const wayId = Number(properties?.osm_id);
            if (!Number.isSafeInteger(wayId) || wayId <= 0) continue;
            byId.set(properties.munichways_id, [...byId.get(properties.munichways_id) ?? [], wayId]);
        }
        if (!features.length) byId.set(String(name ?? '').replace(/\.json$/, ''), []);
        for (const [munichWaysId, ways] of byId) {
            const id = uniqueId(munichWaysId);
            if (!id || !currentIds.has(id)) continue;
            candidates.set(id, [...candidates.get(id) ?? [], {munichWaysId, modifiedTime, ways}]);
        }
    }
    const result = new Map();
    for (const [id, list] of candidates) {
        const exact = list.filter(mapping => mapping.munichWaysId === currentIds.get(id));
        // Several files may carry the same ID; V20 joins them, so V21 does as well.
        const chosen = exact.length ? exact : [...list].sort(newestFirst).slice(0, 1);
        result.set(id, [...new Set(chosen.flatMap(mapping => mapping.ways))]);
    }
    return result;
}
