import test from 'node:test';
import assert from 'node:assert/strict';
import {joinLines, lengthOf, matchCourses, nearCourses, usableHighway} from '../match_routes.mjs';

// A street along the 48.1° parallel from two ways, a parallel cycle path 11 m to the north and a side street.
const ways = new Map([
    [1, [[11.500, 48.1], [11.502, 48.1], [11.504, 48.1]]],
    [2, [[11.508, 48.1], [11.504, 48.1]]],
    [3, [[11.500, 48.1001], [11.508, 48.1001]]],
    [4, [[11.504, 48.1], [11.504, 48.105]]],
]);
const highways = new Map([...ways.keys()].map(id => [id, {cycling: true}]));
const match = (lines, preferred) => matchCourses({courses: {A: lines}, ways, highways, preferred: {A: new Set(preferred)}}).A;

test('a course is cut at the ways it uses, without gaps and with exact geometry', () => {
    const parts = match([[[11.501, 48.1], [11.507, 48.1]]], []);
    assert.deepEqual(parts.map(({id}) => id), [1, 2]);
    assert.deepEqual(parts[0].coordinates.slice(1), [[11.502, 48.1], [11.504, 48.1]]);
    assert.deepEqual(parts[1].coordinates[0], [11.504, 48.1]);
    assert.ok(Math.abs(parts[1].coordinates[1][0] - 11.507) < 1e-9);
    assert.deepEqual(match([[[11.506, 48.1], [11.504, 48.1], [11.504, 48.102]]], []).map(({id}) => id), [2, 4]);
});

test('an inexact course follows the ways of its entries, an exact one stays where it is', () => {
    const drawn = [[[11.501, 48.10004], [11.507, 48.10004]]];
    assert.deepEqual(match(drawn, []).map(({id}) => id), [1, 2]);
    assert.deepEqual(match(drawn, [3]).map(({id}) => id), [3]);
    assert.deepEqual(match([[[11.501, 48.1], [11.507, 48.1]]], [3]).map(({id}) => id), [1, 2]);
});

test('a course on a carriageway with its own cycleway moves to the cycleway', () => {
    const separate = new Map([...highways, [1, {cycling: true, separate: true}], [2, {cycling: true, separate: true}]]);
    const {A} = matchCourses({courses: {A: [[[11.501, 48.1], [11.507, 48.1]]]}, ways, highways: separate, preferred: {A: new Set([3])}});
    assert.deepEqual(A.map(({id}) => id), [3]);
    assert.ok(usableHighway({highway: 'tertiary', 'cycleway:both': 'separate'}).separate);
    assert.ok(usableHighway({highway: 'tertiary', bicycle: 'use_sidepath'}).separate);
    assert.ok(!usableHighway({highway: 'tertiary', 'cycleway:both': 'no'}).separate);
});

test('a course on a way without class:bicycle moves to the rated way beside it', () => {
    const rated = new Map([...ways.keys()].map(id => [id, {cycling: true, unrated: id !== 3}]));
    const course = {courses: {A: [[[11.501, 48.1], [11.507, 48.1]]]}, ways};
    assert.deepEqual(matchCourses({...course, highways: rated}).A.map(({id}) => id), [3]);
    // A rated carriageway wins over its own cycleway without a rating.
    const carriageway = new Map([...ways.keys()].map(id => [id, {cycling: true, separate: id < 3, unrated: id === 3}]));
    assert.deepEqual(matchCourses({...course, highways: carriageway}).A.map(({id}) => id), [1, 2]);
    assert.ok(usableHighway({highway: 'path'}).unrated);
    assert.ok(!usableHighway({highway: 'path', 'class:bicycle': '-1'}).unrated);
});

test('of a carriageway and the cycleway beside it the better rated one counts, if cycling is allowed there', () => {
    const run = (carriageway, cycleway, course = 48.1001) => matchCourses({courses: {A: [[[11.501, course], [11.507, course]]]}, ways,
        highways: new Map([...ways.keys()].map(id => [id, usableHighway(id === 3 ? {highway: 'cycleway', ...cycleway}
            : {highway: 'residential', 'cycleway:both': 'separate', ...carriageway})]))}).A.map(({id}) => id);
    const rating = value => ({'class:bicycle': value});
    // Friedenheimer Straße: yellow carriageway, old red cycleways.
    assert.deepEqual(run(rating('1'), rating('-1')), [1, 2]);
    assert.deepEqual(run({...rating('1'), bicycle: 'use_sidepath'}, rating('-1')), [3]);
    assert.deepEqual(run({...rating('1'), bicycle: 'no'}, rating('-1')), [3]);
    assert.deepEqual(run(rating('1'), rating('1')), [3]);
    assert.deepEqual(run(rating('1'), rating('2'), 48.1), [3]);
});

test('a way agreed by hand stays although a cycleway or a rated way lies beside it', () => {
    const roads = new Map([...ways.keys()].map(id => [id, {cycling: true, separate: id < 3, unrated: id !== 3}]));
    const course = {courses: {A: [[[11.501, 48.1], [11.507, 48.1]]]}, ways, highways: roads};
    assert.deepEqual(matchCourses(course).A.map(({id}) => id), [3]);
    assert.deepEqual(matchCourses({...course, fixed: [1, 2, 99]}).A.map(({id}) => id), [1, 2]);
});

test('unordered pieces are joined over small gaps, larger gaps stay', () => {
    assert.equal(joinLines([[[0, 0], [100, 0]], [[400, 0], [180, 0]], [[600, 0], [700, 0]]]).length, 2);
    const ring = joinLines([[[0, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 40]]])[0];
    assert.deepEqual(ring[ring.length - 1], ring[0]);
    const parts = match([[[11.505, 48.1], [11.507, 48.1]], [[11.5045, 48.1], [11.501, 48.1]]], []);
    assert.ok(Math.abs(parts.reduce((sum, {coordinates}) => sum + lengthOf(coordinates), 0) - lengthOf([[11.501, 48.1], [11.507, 48.1]])) < 1);
});

test('a course out and back on one way keeps the whole piece', () => {
    const parts = match([[[11.504, 48.1], [11.504, 48.103], [11.504, 48.101]]], []);
    const latitudes = parts.filter(({id}) => id === 4).flatMap(({coordinates}) => coordinates.map(([, latitude]) => latitude));
    assert.ok(Math.max(...latitudes) > 48.1029);
});

test('a piece without a way stays in the course and has no id', () => {
    const parts = match([[[11.507, 48.1], [11.508, 48.1], [11.511, 48.1]]], []);
    assert.deepEqual(parts.map(({id}) => id), [2, null]);
    assert.deepEqual(parts[1].coordinates[0], parts[0].coordinates.at(-1));
});

test('only roads and paths near a course are read', () => {
    const near = nearCourses({A: [[[11.5, 48.1], [11.51, 48.1]]]});
    assert.ok(near([11.505, 48.1002]) && !near([11.505, 48.102]) && !near([11.6, 48.1]));
    assert.equal(usableHighway({building: 'yes'}), undefined);
    assert.equal(usableHighway({highway: 'motorway'}), undefined);
    assert.deepEqual(['footway', 'cycleway'].map(highway => usableHighway({highway}).cycling), [false, true]);
    assert.equal(usableHighway({highway: 'footway', bicycle: 'yes'}).cycling, true);
    assert.equal(usableHighway({highway: 'service', access: 'no', psv: 'yes'}).cycling, false);
    assert.equal(usableHighway({highway: 'service', access: 'no', bicycle: 'yes'}).cycling, true);
});
