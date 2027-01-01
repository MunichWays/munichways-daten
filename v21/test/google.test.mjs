import test from 'node:test';
import assert from 'node:assert/strict';
import {getJson, loadMappingFiles, loadSheets} from '../google.mjs';

const reply = (status, body) => ({ok: status < 400, status, json: async () => body});
const wait = async () => {};

test('temporary errors are repeated, permanent ones are not', async () => {
    const answers = [reply(503), reply(429), reply(200, {a: 1})];
    assert.deepEqual(await getJson('https://example.org/x', 't', {fetchImpl: async () => answers.shift(), wait}), {a: 1});
    let calls = 0;
    await assert.rejects(getJson('https://example.org/x', 't', {fetchImpl: async () => { calls++; return reply(404); }, wait}), /HTTP 404/);
    assert.equal(calls, 1);
    await assert.rejects(getJson('https://example.org/x', 't', {fetchImpl: async () => { throw new Error('offline'); }, wait, attempts: 2}), /offline/);
});

test('sheets are read by name and all pages of the mapping folder are followed', async () => {
    const sheets = await loadSheets('id', ['Maßnahmen', 'LK-ausgelagert'], 't', {fetchImpl: async () => reply(200, {valueRanges: [{values: [['a']]}, {}]})});
    assert.deepEqual(sheets, {'Maßnahmen': [['a']], 'LK-ausgelagert': []});
    const fetchImpl = async (url) => reply(200, url.includes('alt=media') ? {file: url.match(/files\/(\w+)/)[1]}
        : url.includes('pageToken=p2') ? {files: [{id: 'b'}]} : {files: [{id: 'a'}], nextPageToken: 'p2'});
    assert.deepEqual((await loadMappingFiles('folder', 't', {fetchImpl})).map(file => file.content.file), ['a', 'b']);
});
