// node compare_v20.mjs <MunichWays_V21.geojson> <IST_RadlVorrangNetz_Oberbayern_V20.geojson>
// Every entry of V21 must have the same OSM ways and texts as in V20. Only a report, never an error.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {uniqueId} from './mappings.mjs';

export function compare(v21, v20) {
    const before = new Map();
    for (const {properties} of v20.features) {
        const ids = String(properties.munichways_id ?? '').split(',').map(uniqueId).filter(Boolean);
        for (const id of ids) {
            const entry = before.get(id) ?? {ways: new Set()};
            entry.ways.add(Number(properties.osm_id));
            // Joined texts of several entries cannot be told apart, so only single ones are compared.
            if (ids.length === 1) entry.properties = properties;
            before.set(id, entry);
        }
    }
    const result = {compared: 0, onlyInV21: [], waysMissing: {}, waysAdded: {}, textChanged: {}};
    for (const {id, properties} of v21.features) {
        const old = before.get(id);
        if (!old) {
            result.onlyInV21.push(id);
            continue;
        }
        result.compared++;
        const now = new Set(properties.osm_ids);
        const missing = [...old.ways].filter(way => !now.has(way)), added = [...now].filter(way => !old.ways.has(way));
        if (missing.length) result.waysMissing[id] = missing;
        if (added.length) result.waysAdded[id] = added;
        if (!old.properties) continue;
        const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
        const changed = Object.keys(old.properties).filter(key => key.startsWith('munichways_') && key !== 'munichways_id'
            && !['munichways_mw_rv_route', 'munichways_route_link', 'munichways_net_type_plan', 'munichways_net_type_target'].includes(key)
            && clean(old.properties[key]) !== clean(properties[key]));
        if (changed.length) result.textChanged[id] = changed;
    }
    return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [v21, v20] = await Promise.all(process.argv.slice(2, 4).map(async path => JSON.parse(await readFile(path, 'utf8'))));
    const result = compare(v21, v20);
    for (const [key, value] of Object.entries(result)) {
        const list = Array.isArray(value) ? value : Object.entries(value);
        console.log(typeof value === 'number' ? `${key}: ${value}` : `${key}: ${list.length} ${JSON.stringify(list.slice(0, 8))}`);
    }
}
