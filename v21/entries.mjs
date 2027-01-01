// Turns the values of the Google Sheet into plain entries. Columns are found by
// their heading, so moving or adding columns does not break the export.

export const ENTRY_SHEETS = ['Maßnahmen', 'LK-ausgelagert'];
export const ROUTE_SHEET = 'Hauptstrecken';

const REQUIRED = ['unique_id', 'MunichWays_ID', 'Name', 'Farbe', 'Bezirk_Link',
    'Strecken_IST', 'Bezirksnetz_IST', 'Strecken_ZIEL', 'Netz_ZIEL'];
const REQUIRED_ROUTE = ['Name', 'Nr', 'IST', 'ZIEL', 'Art', 'Link'];

// Property names are those of V20, so that readers keep their code.
const TEXT_FIELDS = {
    munichways_name: 'Name',
    munichways_color: 'Farbe',
    munichways_happy_bike_level: 'Happy_Bike_Level',
    munichways_current: 'IST_Situation',
    munichways_target: 'SOLL_Massnahmen',
    munichways_description: 'Beschreibung',
    munichways_status_implementation: 'Status_Umsetzung',
    munichways_neuralgic_point: 'Neuralgischer_Punkt',
    munichways_measure_category_link: 'Massnahmen_Kategorie_Link',
    munichways_district_link: 'Bezirk_Link',
    munichways_mapillary_link: 'Mapillary_Link',
};

const text = (value) => String(value ?? '').trim();
const isYes = (value) => text(value).toLowerCase() === 'ja';
/** "A, B" → ["A", "B"]. The comma is what the multiple choice lists of Google Sheets write. */
export const splitNames = (value) => [...new Set(text(value).split(',').map(name => name.trim()).filter(name => name && name !== '-'))];

function table(name, rows, required) {
    const [heading = [], ...body] = rows ?? [];
    const columns = new Map(heading.map((title, index) => [text(title), index]));
    const missing = required.filter(title => !columns.has(title));
    if (missing.length) {
        throw new Error(`Blatt ${name}: Spalte fehlt: ${missing.join(', ')}`);
    }
    return body.map(row => (title) => text(row[columns.get(title)]));
}

export function readRoutes(rows) {
    const routes = table(ROUTE_SHEET, rows, REQUIRED_ROUTE).filter(cell => cell('Name')).map(cell => ({
        name: cell('Name'), number: cell('Nr'), current: isYes(cell('IST')), target: isYes(cell('ZIEL')),
        type: cell('Art'), link: cell('Link'),
    }));
    const names = new Set();
    for (const {name} of routes) {
        if (names.has(name)) throw new Error(`Blatt ${ROUTE_SHEET}: ${name} steht doppelt`);
        if (name.includes(',')) throw new Error(`Blatt ${ROUTE_SHEET}: Komma im Namen ist nicht erlaubt: ${name}`);
        names.add(name);
    }
    return routes;
}

/**
 * sheets: {"Maßnahmen": rows, "LK-ausgelagert": rows}, each with its heading in the first row.
 * Returns the entries of V21 (Munich, plus everything in the current or target network) and
 * problems that somebody has to fix in the sheet.
 */
export function readEntries(sheets, routes) {
    const known = new Map(routes.map(route => [route.name, route]));
    const entries = [], problems = [], seen = new Set();
    let skipped = 0;
    for (const sheet of ENTRY_SHEETS) {
        for (const cell of table(sheet, sheets[sheet], REQUIRED)) {
            const munichWaysId = cell('MunichWays_ID');
            const id = cell('unique_id').replace(/\.0$/, '');
            if (!munichWaysId || !/^\d+$/.test(id) || cell('Name').includes('*ENDE*')) continue;
            if (seen.has(id)) throw new Error(`unique_id ${id} steht doppelt in der Masterliste`);
            seen.add(id);

            const pick = (title, flag) => splitNames(cell(title)).filter(name => {
                if (known.get(name)?.[flag]) return true;
                problems.push(`${id}: ${title} „${name}“ ${known.has(name) ? 'ist dort nicht als ' + (flag === 'current' ? 'IST' : 'ZIEL') + ' eingetragen' : 'fehlt im Blatt ' + ROUTE_SHEET}`);
                return false;
            });
            const currentRoutes = pick('Strecken_IST', 'current');
            const targetRoutes = pick('Strecken_ZIEL', 'target');
            const district = isYes(cell('Bezirksnetz_IST'));
            if (currentRoutes.length && district) {
                problems.push(`${id}: steht auf einer Hauptstrecke und im Bezirksnetz, es gilt die Hauptstrecke`);
            }
            const targetNetwork = cell('Netz_ZIEL') === '-' ? '' : cell('Netz_ZIEL');
            if (!['', 'IR II', 'IR III'].includes(targetNetwork)) {
                problems.push(`${id}: Netz_ZIEL „${targetNetwork}“ ist unbekannt`);
            }
            const inNetwork = currentRoutes.length || district || targetRoutes.length || targetNetwork;
            if (!munichWaysId.startsWith('LHM') && !inNetwork) {
                skipped++;
                continue;
            }

            const properties = {munichways_id: munichWaysId};
            for (const [property, title] of Object.entries(TEXT_FIELDS)) properties[property] = cell(title);
            properties.munichways_links = [cell('Links'), cell('Karten_Links')].filter(value => value && value !== '-').join('\n');
            properties.munichways_netz_ist = currentRoutes.length ? 'Hauptstrecke' : district ? 'Bezirksstrecke' : '';
            properties.munichways_strecken_ist = currentRoutes;
            properties.munichways_netz_ziel = targetNetwork;
            properties.munichways_strecken_ziel = targetRoutes;
            // Empty values are left out instead of repeating "" thousands of times.
            entries.push({id, properties: Object.fromEntries(Object.entries(properties).filter(([, value]) => value.length > 0))});
        }
    }
    return {entries, problems, skipped};
}
