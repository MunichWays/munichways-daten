import test from 'node:test';
import assert from 'node:assert/strict';
import {readEntries, readRoutes, splitNames} from '../entries.mjs';

const ROUTES = [['Name', 'Nr', 'IST', 'ZIEL', 'Art', 'Link'],
    ['Radl-Stammstrecke', 'RV04', 'ja', 'ja', 'Hauptstrecke', 'https://example.org/rv4'],
    ['Isarradweg', 'RT01', 'ja', 'ja', 'Hauptstrecke', ''],
    ['Fürstenfeldbruck', 'RS04', '', 'ja', 'IR II', '']];
// The new columns stand at different places in both sheets on purpose.
const HEAD = ['unique_id', 'MunichWays_ID', 'Name', 'Farbe', 'Bezirk_Link', 'Links', 'Karten_Links', 'Strecken_IST', 'Bezirksnetz_IST', 'Strecken_ZIEL', 'Netz_ZIEL'];
const LK_HEAD = ['Netz_ZIEL', 'Strecken_ZIEL', 'Bezirksnetz_IST', 'Strecken_IST', 'unique_id', 'MunichWays_ID', 'Name', 'Farbe', 'Bezirk_Link'];
const city = (id, ist = '', bezirk = '', ziel = '', netz = '', more = {}) =>
    [id, more.mwId ?? `LHM-West.BA21_${id}`, more.name ?? `Weg ${id}`, 'grün', 'BA21', more.links ?? '', more.maps ?? '', ist, bezirk, ziel, netz];
const country = (id, ist = '', bezirk = '', ziel = '', netz = '') => [netz, ziel, bezirk, ist, id, `LK-DAH.Dachau_${id}`, `Weg ${id}`, 'rot', 'Dachau'];
const read = (cityRows, countryRows = []) => readEntries(
    {'Maßnahmen': [HEAD, ...cityRows], 'LK-ausgelagert': [LK_HEAD, ...countryRows]}, readRoutes(ROUTES));

test('IST and ZIEL are read separately', () => {
    const {entries, problems} = read([
        city(12001, 'Radl-Stammstrecke, Isarradweg', '', 'Radl-Stammstrecke', 'IR III'),
        city(12002, '', 'ja', 'Fürstenfeldbruck, Radl-Stammstrecke', 'IR II'),
        city(12003),
    ]);
    assert.deepEqual(problems, []);
    const [both, future, none] = entries.map(entry => entry.properties);
    assert.equal(both.munichways_netz_ist, 'Hauptstrecke');
    assert.deepEqual(both.munichways_strecken_ist, ['Radl-Stammstrecke', 'Isarradweg']);
    assert.deepEqual(both.munichways_strecken_ziel, ['Radl-Stammstrecke']);
    assert.equal(future.munichways_netz_ist, 'Bezirksstrecke');
    assert.equal('munichways_strecken_ist' in future, false);
    assert.deepEqual(future.munichways_strecken_ziel, ['Fürstenfeldbruck', 'Radl-Stammstrecke']);
    assert.equal(future.munichways_netz_ziel, 'IR II');
    assert.equal(Object.keys(none).some(key => key.includes('netz')), false);
});

test('outside Munich only entries of the current or target network count', () => {
    const {entries, skipped} = read([], [
        country(13001), country(13002, 'Radl-Stammstrecke'), country(13003, '', 'ja'), country(13004, '', '', 'Fürstenfeldbruck'),
        country(13005, '-', '', '-', '-'),
    ]);
    assert.deepEqual(entries.map(entry => entry.id), ['13002', '13003', '13004']);
    assert.equal(skipped, 2);
});

test('mistyped names are reported and never published', () => {
    const {entries, problems} = read([city(12001, 'Radlstammstrecke', 'ja'), city(12002, 'Fürstenfeldbruck'), city(12003, 'Isarradweg', 'ja', '', 'IR V')]);
    assert.equal(entries[0].properties.munichways_netz_ist, 'Bezirksstrecke');
    assert.equal(entries[1].properties.munichways_netz_ist, undefined);
    assert.equal(entries[2].properties.munichways_netz_ist, 'Hauptstrecke');
    assert.deepEqual(problems.map(problem => problem.slice(0, 5)), ['12001', '12002', '12003', '12003']);
    assert.match(problems[0], /Radlstammstrecke.*fehlt/);
});

test('empty values, rows without ID and the end marker are left out', () => {
    const {entries} = read([city(12001, '', '', '', '', {links: 'a', maps: 'b'}), city('', '', '', '', '', {mwId: ''}),
        [], city(12002, '', '', '', '', {name: '99_**ENDE*'}), city(12003, '', '', '', '', {links: '-'})]);
    assert.deepEqual(entries.map(entry => entry.id), ['12001', '12003']);
    assert.equal(entries[0].properties.munichways_links, 'a\nb');
    assert.equal('munichways_links' in entries[1].properties, false);
    assert.equal('munichways_description' in entries[0].properties, false);
});

test('a missing column, a duplicate unique_id or route stops the export', () => {
    assert.throws(() => readEntries({'Maßnahmen': [HEAD.slice(0, -1)], 'LK-ausgelagert': [LK_HEAD]}, []), /Maßnahmen: Spalte fehlt: Netz_ZIEL/);
    assert.throws(() => readEntries({}, []), /Spalte fehlt/);
    assert.throws(() => read([city(12001)], [country(12001)]), /12001 steht doppelt/);
    assert.throws(() => readRoutes([...ROUTES, ROUTES[1]]), /steht doppelt/);
    assert.throws(() => readRoutes([...ROUTES, ['A, B', '', '', '', '', '']]), /Komma/);
});

test('names are split like the multiple choice lists of Google Sheets', () => {
    assert.deepEqual(splitNames(' A, B ,A,, - '), ['A', 'B']);
    assert.deepEqual(splitNames(undefined), []);
});
