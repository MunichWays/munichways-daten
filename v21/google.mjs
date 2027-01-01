import crypto from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

/** Signs in with a service account and only asks for reading rights. */
export async function signIn({private_key: privateKey, client_email: issuer, token_uri: audience}, {fetchImpl = fetch} = {}) {
    const now = Math.floor(Date.now() / 1000);
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${encode({alg: 'RS256', typ: 'JWT'})}.${encode({
        iss: issuer, aud: audience, iat: now, exp: now + 3600,
        scope: 'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.readonly',
    })}`;
    const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url');
    const response = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST',
        body: new URLSearchParams({grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}`}),
    });
    if (!response.ok) throw new Error(`Google sign-in failed: HTTP ${response.status}`);
    return (await response.json()).access_token;
}

/** Repeats requests on rate limits and temporary errors. */
export async function getJson(url, token, {fetchImpl = fetch, wait = delay, attempts = 5} = {}) {
    for (let attempt = 1; ; attempt++) {
        let problem;
        try {
            const response = await fetchImpl(url, {headers: {Authorization: `Bearer ${token}`}, signal: AbortSignal.timeout(60000)});
            if (response.ok) return await response.json();
            problem = new Error(`Google answered HTTP ${response.status} for ${new URL(url).pathname}`);
            if (response.status < 500 && ![403, 429].includes(response.status)) throw Object.assign(problem, {final: true});
        } catch (error) {
            if (error.final) throw error;
            problem ??= error;
        }
        if (attempt === attempts) throw problem;
        await wait(1000 * 2 ** attempt);
    }
}

export async function loadSheets(spreadsheetId, names, token, options) {
    const params = new URLSearchParams([...names.map(name => ['ranges', `'${name}'`]), ['valueRenderOption', 'UNFORMATTED_VALUE']]);
    const {valueRanges} = await getJson(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${params}`, token, options);
    return Object.fromEntries(names.map((name, index) => [name, valueRanges[index].values ?? []]));
}

export async function loadMappingFiles(folderId, token, options) {
    const files = [];
    let pageToken;
    do {
        const params = new URLSearchParams({
            q: `'${folderId}' in parents and trashed=false`, pageSize: '1000',
            fields: 'nextPageToken,files(id,name,modifiedTime)', ...pageToken && {pageToken},
        });
        const page = await getJson(`https://www.googleapis.com/drive/v3/files?${params}`, token, options);
        files.push(...page.files);
        pageToken = page.nextPageToken;
    } while (pageToken);
    let next = 0;
    await Promise.all(Array.from({length: 20}, async () => {
        while (next < files.length) {
            const file = files[next++];
            file.content = await getJson(`https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`, token, options);
        }
    }));
    return files;
}
