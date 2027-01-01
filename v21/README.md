# V21-Export

Baut aus Masterliste, Zuordnungen und OpenStreetMap die Dateien `MunichWays_V21.geojson` und
`Hauptstrecken.geojson`. Felder: [schema/MunichWays_V21.md](../schema/MunichWays_V21.md).
Die V20 läuft unverändert weiter.

## Eingaben

| Quelle | Inhalt |
|---|---|
| Google Sheet, Blätter `Maßnahmen` und `LK-ausgelagert` | Einträge. Spalten werden über die Überschrift gefunden, die Reihenfolge ist egal. |
| Google Sheet, Blatt `Hauptstrecken` | Name, Nr, IST, ZIEL, Art, Link je Strecke |
| Google-Drive-Ordner mit den Zuordnungen | OSM-Wege je Eintrag, erkannt an der `unique_id` |
| Geofabrik, Oberbayern | aktuelle Geometrie der Wege |
| `hauptstrecken_verlauf.json` | festgelegter Verlauf der Hauptstrecken, wird bei jedem Lauf auf die OSM-Wege gelegt (`match_routes.mjs`) |

Mehrere Strecken stehen in einer Zelle mit Komma getrennt, so wie es die Mehrfachauswahl in Google Sheets schreibt.
Ein unbekannter Streckenname wird nicht veröffentlicht und steht als Problem im Bericht.
Fehlt eine Spalte, ist eine `unique_id` doppelt oder kommen weniger als 3.500 Einträge heraus, bricht der Lauf ab.

## Veröffentlichung

Der Workflow `v21.yml` läuft nur von Hand und baut dann ohne zu veröffentlichen. Mit dem Haken
„veröffentlichen“ folgen zwei Schritte:

1. **GitHub-Release** `v21-JJJJ-MM-TT` (`publish/release.sh`), nur wenn sich der Inhalt geändert hat. Eigene Projekte lesen von hier:
   - `https://github.com/MunichWays/munichways-daten/releases/latest/download/MunichWays_V21.geojson`
   - `https://github.com/MunichWays/munichways-daten/releases/latest/download/Hauptstrecken.geojson`
   - beide auch mit `.gz`, dazu `MunichWays_V21.report.json`
2. **Webspace** `https://www.munichways.de/App/` für uMap und Website, mit datierter Kopie in `/save`
   (`publish/ftp_upload.sh`). Eine Datei bekommt ihren Namen erst, wenn sie vollständig ist. Gelöscht wird nichts.
   Danach vergleicht `publish/verify_public.sh` die öffentliche Datei und fragt bei einer HTML-Antwort nach
   1, 5 und 15 Minuten noch einmal. Die Antwort steht im Log.

### GPX-Dateien der Hauptstrecken

`strecken_gpx.mjs` baut je Hauptstrecke eine GPX-Datei über das Routing von RadlNavi. Jedes Programm kann den Track lesen,
RadlNavi und die App bekommen dazu Abbiegehinweise. Die Dateien liegen im Release und unter
`https://www.munichways.de/App/strecken/<name>.gpx`, zum Beispiel `isartalbahnweg-sauerlach.gpx`.

- Start, Ziel und feste Zwischenziele stehen in `strecken_gpx.json`. Eine neue Strecke braucht dort einen Eintrag.
- Weitere Zwischenziele setzt das Skript selbst, so wenige wie möglich, bis die Route dem Verlauf folgt.
- Die Datei zeigt nur die Hinfahrt. Seitenäste fehlen, Lücken im Verlauf schließt das Routing.
- Weicht die Route auf mehr als 10 % ihrer Länge vom Verlauf ab, entsteht keine neue Datei und die letzte bleibt.
  Häufige Ursache: ein Weg, der in OSM gesperrt ist. Die Hinweise stehen als Warnung im Lauf.
- Fällt das Routing aus, erscheinen die übrigen Daten trotzdem.

Schlägt nur der Webspace fehl, reicht ein neuer Lauf: Er lädt hoch, auch wenn das Release schon besteht.

Die OSM-Datei lädt der Lauf einmal am Tag und hebt sie im GitHub-Cache auf. Weitere Läufe am selben Tag nutzen
dieselbe Datei. Der Tag beginnt um 3 Uhr UTC, weil Geofabrik nachts eine neue Datei veröffentlicht. Soll ein Lauf
neuere OSM-Daten holen, vorher unter „Actions“ → „Caches“ den Eintrag `osm-oberbayern-…` löschen.
Antwortet Geofabrik nicht, versucht es der Lauf nach 1, 2, 5 und 12 Minuten noch einmal. Scheitert auch das,
hilft oft ein neuer Lauf, weil er meist auf einem anderen GitHub-Rechner startet.

Tests der Skripte (Linux, mit `lftp`, `jq`, `pyftpdlib` und `pyopenssl`): `bash publish/test/test_publish.sh`

## Lokal starten

Node 20 oder neuer:

```sh
cd v21
npm ci
npm test
node main.mjs --werte werte.json --zuordnungen zuordnungen.json --osm map.osm.pbf --ausgabe ../data
node compare_v20.mjs ../data/MunichWays_V21.geojson IST_RadlVorrangNetz_Oberbayern_V20.geojson
```

- `werte.json`: `{"Maßnahmen": [[Überschriften], [Zeile], …], "LK-ausgelagert": […], "Hauptstrecken": […]}`
- `zuordnungen.json`: `[{"name": "….json", "modifiedTime": "…", "content": FeatureCollection}, …]`

Ohne `--werte` und `--zuordnungen` liest der Lauf Google direkt. Dafür liegt der Service-Account als `secret.json`
in `v21/`. Die Datei ist in `.gitignore` und darf nie ins Repo. Der Zugriff ist nur lesend.
