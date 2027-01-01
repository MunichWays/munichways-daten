import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {downloadOsm} from '../download_osm.mjs';

async function fixture(t) {
    const directory = await mkdtemp(join(tmpdir(), 'osm-download-'));
    t.after(() => rm(directory, {recursive: true, force: true}));
    return {directory, destination: join(directory, 'map.osm.pbf')};
}

test('retries connection and HTTP failures before completing the download', async t => {
    const {directory, destination} = await fixture(t);
    const delays = [];
    const lines = [];
    let calls = 0;
    await downloadOsm(destination, {
        fetchImpl: async (_url, options) => {
            assert.ok(options.signal instanceof AbortSignal);
            calls++;
            if (calls === 1) throw new TypeError('fetch failed', {cause: Object.assign(new Error('refused'), {code: 'ECONNREFUSED'})});
            if (calls === 2) return new Response('Unavailable', {status: 503});
            return new Response('complete PBF');
        },
        wait: async ms => delays.push(ms),
        log: line => lines.push(line),
    });
    assert.equal(calls, 3);
    assert.deepEqual(delays, [60_000, 120_000]);
    assert.match(lines[0], /1\/5 failed: fetch failed, ECONNREFUSED; retrying in 60s/);
    assert.equal(await readFile(destination, 'utf8'), 'complete PBF');
    assert.deepEqual(await readdir(directory), ['map.osm.pbf']);
});

test('restarts interrupted bodies without retaining partial bytes', async t => {
    const {directory, destination} = await fixture(t);
    let calls = 0;
    await downloadOsm(destination, {
        fetchImpl: async () => {
            if (++calls > 1) return new Response('complete');
            return new Response(new ReadableStream({
                start(controller) { controller.enqueue(new TextEncoder().encode('partial')); },
                pull(controller) { controller.error(new Error('connection reset')); },
            }));
        },
        wait: async () => {},
        log: () => {},
    });
    assert.equal(calls, 2);
    assert.equal(await readFile(destination, 'utf8'), 'complete');
    assert.deepEqual(await readdir(directory), ['map.osm.pbf']);
});

test('exhausted retries preserve the existing file and remove temporary data', async t => {
    const {directory, destination} = await fixture(t);
    await writeFile(destination, 'existing');
    let calls = 0;
    let waited = 0;
    await assert.rejects(downloadOsm(destination, {
        fetchImpl: async () => { calls++; throw new Error('ECONNREFUSED'); },
        wait: async ms => { waited += ms; },
        log: () => {},
    }), /failed after 5 attempts/);
    assert.equal(calls, 5);
    assert.equal(waited, 20 * 60 * 1000);
    assert.equal(await readFile(destination, 'utf8'), 'existing');
    assert.deepEqual(await readdir(directory), ['map.osm.pbf']);
});
