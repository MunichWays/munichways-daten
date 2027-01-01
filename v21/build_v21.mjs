// Pure functions without network or file access: same input, same bytes.

const round = ([longitude, latitude]) => [Math.round(longitude * 1e6) / 1e6, Math.round(latitude * 1e6) / 1e6];

/**
 * entries: from readEntries(), waysByEntry: Map unique_id → [way id], ways: Map way id → [[lon, lat], …].
 * One feature per entry. Part i of the MultiLineString is the way osm_ids[i].
 */
export function buildV21({entries, waysByEntry, ways}) {
    const features = [], missingWays = {}, withoutWay = [];
    let withoutMapping = 0;
    const usedWays = new Set();
    for (const {id, properties} of [...entries].sort((a, b) => Number(a.id) - Number(b.id))) {
        const mapped = waysByEntry.get(id);
        if (!mapped?.length) {
            withoutMapping++;
            continue;
        }
        const osmIds = [...new Set(mapped)].sort((a, b) => a - b).filter(wayId => ways.get(wayId)?.length > 1);
        const missing = mapped.filter(wayId => !osmIds.includes(wayId));
        if (missing.length) missingWays[id] = missing.sort((a, b) => a - b);
        if (!osmIds.length) {
            withoutWay.push(id);
            continue;
        }
        osmIds.forEach(wayId => usedWays.add(wayId));
        features.push({
            type: 'Feature', id,
            geometry: {type: 'MultiLineString', coordinates: osmIds.map(wayId => ways.get(wayId).map(round))},
            properties: {unique_id: id, ...properties, osm_ids: osmIds},
        });
    }
    const count = (key, value) => features.filter(feature => feature.properties[key] === value).length;
    return {
        geojson: {type: 'FeatureCollection', schema: 'munichways-v21', schemaVersion: 1, features},
        report: {
            entries: features.length, ways: usedWays.size,
            network: {
                Hauptstrecke: count('munichways_netz_ist', 'Hauptstrecke'), Bezirksstrecke: count('munichways_netz_ist', 'Bezirksstrecke'),
                'IR II': count('munichways_netz_ziel', 'IR II'), 'IR III': count('munichways_netz_ziel', 'IR III'),
            },
            entriesWithoutMapping: withoutMapping, entriesWithoutExistingWay: withoutWay, missingWays,
        },
    };
}

/**
 * One feature per Hauptstrecke with its agreed course. The entries alone leave gaps and
 * stick out, because an OSM way can be longer than the part a route uses.
 * courses: {name: [{id, coordinates}]} from matchCourses(). Part i lies on the way osm_ids[i],
 * null where there is none.
 */
export function buildRoutes(routes, courses) {
    const current = routes.filter(route => route.current);
    const missing = current.filter(route => !courses[route.name]?.length).map(route => route.name);
    const unknown = Object.keys(courses).filter(name => !current.some(route => route.name === name));
    if (missing.length || unknown.length) {
        throw new Error(`Hauptstrecken passen nicht zu den Verläufen. Ohne Verlauf: ${missing.join(', ') || '-'}; nicht im Blatt: ${unknown.join(', ') || '-'}`);
    }
    return {
        type: 'FeatureCollection', schema: 'munichways-hauptstrecken', schemaVersion: 1,
        features: current.map(({name, number, link}) => ({
            type: 'Feature', id: name,
            geometry: {type: 'MultiLineString', coordinates: courses[name].map(({coordinates}) => coordinates.map(round))},
            properties: {
                ...Object.fromEntries(Object.entries({name, number, link}).filter(([, value]) => value && value !== '-')),
                osm_ids: courses[name].map(({id}) => id),
            },
        })),
    };
}
