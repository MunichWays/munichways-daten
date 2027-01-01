import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildRoutes, buildV21} from '../build_v21.mjs';
import {compare} from '../compare_v20.mjs';

const ways = new Map([[7, [[11.51234567, 48.1], [11.52, 48.1]]], [5, [[11.5, 48.1], [11.51234567, 48.1]]], [9, [[11.6, 48.2], [11.61, 48.2]]], [4, [[11.6, 48.2]]]]);
const entry = (id, properties = {}) => ({id, properties: {munichways_id: `LHM-West.BA21_${id}`, ...properties}});
const input = (reverse = false) => {
    const entries = [entry('12002'), entry('12001', {munichways_netz_ist: 'Hauptstrecke'}), entry('12003'), entry('12004'), entry('12005')];
    return {entries: reverse ? entries.reverse() : entries, ways,
        waysByEntry: new Map([['12001', reverse ? [5, 7] : [7, 5]], ['12002', [7, 8, 4]], ['12003', [8]], ['12004', []]])};
};

test('one feature per entry, part i of the geometry is osm_ids[i]', () => {
    const {features} = buildV21(input()).geojson;
    assert.deepEqual(features.map(feature => [feature.id, feature.properties.osm_ids]), [['12001', [5, 7]], ['12002', [7]]]);
    for (const {geometry, properties} of features) {
        assert.equal(geometry.type, 'MultiLineString');
        assert.equal(geometry.coordinates.length, properties.osm_ids.length);
        properties.osm_ids.forEach((id, i) => assert.deepEqual(geometry.coordinates[i][0].map(value => value.toFixed(5)), ways.get(id)[0].map(value => value.toFixed(5))));
    }
    assert.equal(features[1].geometry.coordinates[0][0][0], 11.512346);
});

test('vanished ways and entries without a way are reported', () => {
    const {report} = buildV21(input());
    assert.deepEqual(report.missingWays, {12002: [4, 8], 12003: [8]});
    assert.deepEqual(report.entriesWithoutExistingWay, ['12003']);
    assert.equal(report.entriesWithoutMapping, 2);
    assert.deepEqual([report.entries, report.ways, report.network.Hauptstrecke], [2, 2, 1]);
});

test('the order of the input does not change the file', () => {
    assert.equal(JSON.stringify(buildV21(input()).geojson), JSON.stringify(buildV21(input(true)).geojson));
});

test('main routes need a course, and a course needs a route', () => {
    const route = (name, current = true) => ({name, number: 'RV04', link: '', current});
    const line = [{id: 5, coordinates: [[11.5, 48.1], [11.55, 48.1]]}, {id: null, coordinates: [[11.55, 48.1], [11.6, 48.1]]}];
    const {features} = buildRoutes([route('A'), route('Nur Ziel', false)], {A: line});
    assert.deepEqual(features.map(feature => feature.properties), [{name: 'A', number: 'RV04', osm_ids: [5, null]}]);
    assert.equal(features[0].geometry.coordinates.length, 2);
    assert.throws(() => buildRoutes([route('A'), route('B')], {A: line}), /Ohne Verlauf: B/);
    assert.throws(() => buildRoutes([route('A')], {A: line, C: line}), /nicht im Blatt: C/);
});

test('the stored courses are complete lines around Munich', async () => {
    const courses = JSON.parse(await readFile(new URL('../hauptstrecken_verlauf.json', import.meta.url), 'utf8'));
    assert.equal(Object.keys(courses).length, 18);
    for (const [name, lines] of Object.entries(courses)) for (const line of lines) {
        assert.ok(line.length > 1, name);
        for (const [longitude, latitude] of line) assert.ok(longitude > 11 && longitude < 12.2 && latitude > 47.8 && latitude < 48.5, `${name} ${longitude} ${latitude}`);
    }
});

test('the comparison with V20 separates joined entries', () => {
    const v21 = buildV21(input()).geojson;
    const way = (osm_id, ...ids) => ({properties: {osm_id, munichways_id: ids.map(id => `LHM-West.BA21_${id}_RV04`).join(','), munichways_name: ids.length > 1 ? 'a,b' : 'a'}});
    const result = compare(v21, {features: [way(5, '12001'), way(7, '12001', '12002'), way(9, '12002')]});
    assert.equal(result.compared, 2);
    assert.deepEqual(result.waysMissing, {12002: [9]});
    assert.deepEqual(result.waysAdded, {});
    assert.deepEqual(result.textChanged, {12001: ['munichways_name'], 12002: ['munichways_name']});
});
