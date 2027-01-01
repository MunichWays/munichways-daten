import {createWriteStream} from 'node:fs';
import {rename, rm} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

const OSM_URL = 'https://download.geofabrik.de/europe/germany/bayern/oberbayern-latest.osm.pbf';
// 20 minutes in total, so that a short outage at Geofabrik does not end the run.
const WAITS_SECONDS = [60, 120, 300, 720];

export async function downloadOsm(destination, {
    fetchImpl = fetch,
    wait = delay,
    waits = WAITS_SECONDS,
    timeoutMs = 15 * 60 * 1000,
    log = console.log,
} = {}) {
    const temporaryPath = `${destination}.part`;
    const attempts = waits.length + 1;
    for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
            const response = await fetchImpl(OSM_URL, {signal: AbortSignal.timeout(timeoutMs)});
            if (!response.ok) {
                await response.body?.cancel();
                throw new Error(`OSM download returned HTTP ${response.status}`);
            }
            if (!response.body) throw new Error('OSM download returned no body');
            // pipeline waits for the file to finish and applies backpressure.
            await pipeline(Readable.fromWeb(response.body), createWriteStream(temporaryPath));
            await rename(temporaryPath, destination);
            log('download done.');
            return;
        } catch (error) {
            await rm(temporaryPath, {force: true});
            if (attempt === attempts) {
                throw new Error(`OSM download failed after ${attempts} attempts`, {cause: error});
            }
            const seconds = waits[attempt - 1];
            const reason = [error.message, error.cause?.code].filter(Boolean).join(', ');
            log(`OSM download attempt ${attempt}/${attempts} failed: ${reason}; retrying in ${seconds}s ...`);
            await wait(seconds * 1000);
        }
    }
}

// node download_osm.mjs map.osm.pbf
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    await downloadOsm(process.argv[2] ?? 'map.osm.pbf');
}
