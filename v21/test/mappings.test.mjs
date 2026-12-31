import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveWays, uniqueId} from '../mappings.mjs';

const file = (name, modifiedTime, ...features) => ({name: `${name}.json`, modifiedTime, content: {type: 'FeatureCollection',
    features: features.map(([munichways_id, osm_id]) => ({type: 'Feature', properties: {munichways_id, osm_id}}))}});
const current = new Map([['12912', 'LHM-West.BA21_12912'], ['12913', 'LHM-West.BA21_12913_RV04']]);

test('the unique_id is read from every form of MunichWays_ID', () => {
    for (const [id, expected] of [['LHM-West.BA21_12912_RV04', '12912'], ['LHM-West.BA22_13104', '13104'],
        ['LHM-Mitte.BA02_10147_MRR02|- |RV02S', '10147'], ['LHM-Süd.BA07_10681_', '10681'], ['veraltet_1x_7_Ab', undefined], [undefined, undefined]]) {
        assert.equal(uniqueId(id), expected, id);
    }
});

test('a mapping survives a changed MunichWays_ID', () => {
    const ways = resolveWays([file('LHM-West.BA21_12912_RV04', '2026-01-01', ['LHM-West.BA21_12912_RV04', 2], ['LHM-West.BA21_12912_RV04', '1'])], current);
    assert.deepEqual([...ways], [['12912', [2, 1]]]);
});

test('the current ID wins, otherwise the newest mapping', () => {
    const old = file('a', '2026-01-01', ['LHM-West.BA21_12912', 1]), newer = file('b', '2026-05-01', ['LHM-West.BA21_12912_RV04', 2]);
    assert.deepEqual(resolveWays([old, newer], current).get('12912'), [1]);
    const x = file('c', '2026-01-01', ['LHM-West.BA21_12913', 3]), y = file('d', '2026-05-01', ['LHM-West.BA21_12913_RS04', 4]);
    assert.deepEqual(resolveWays([x, y], current).get('12913'), [4]);
});

test('a deliberately empty mapping counts, broken IDs and unknown entries do not', () => {
    const ways = resolveWays([file('LHM-West.BA21_12912', '2026-05-01'), file('b', '2026-01-01', ['LHM-West.BA21_12912_RV04', 2]),
        file('c', '2026-01-01', ['LHM-West.BA21_99999', 5]), file('d', '2026-01-01', ['LHM-West.BA21_12913_RV04', '-'])], current);
    assert.deepEqual([...ways], [['12912', []]]);
});
