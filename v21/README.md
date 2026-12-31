# V21-Export

Baut aus Masterliste, Zuordnungen und OpenStreetMap die Dateien `MunichWays_V21.geojson` und
`Hauptstrecken.geojson`. Felder: [schema/MunichWays_V21.md](../schema/MunichWays_V21.md).
Veröffentlicht wird hier noch nichts. Die V20 läuft unverändert weiter.

## Eingaben

| Quelle | Inhalt |
|---|---|
| Google Sheet, Blätter `Maßnahmen` und `LK-ausgelagert` | Einträge. Spalten werden über die Überschrift gefunden, die Reihenfolge ist egal. |
| Google Sheet, Blatt `Hauptstrecken` | Name, Nr, IST, ZIEL, Art, Link je Strecke |
| Google-Drive-Ordner mit den Zuordnungen | OSM-Wege je Eintrag, erkannt an der `unique_id` |
| Geofabrik, Oberbayern | aktuelle Geometrie der Wege |
| `hauptstrecken_verlauf.json` | festgelegter Verlauf der Hauptstrecken |

Mehrere Strecken stehen in einer Zelle mit Komma getrennt, so wie es die Mehrfachauswahl in Google Sheets schreibt.
Ein unbekannter Streckenname wird nicht veröffentlicht und steht als Problem im Bericht.
Fehlt eine Spalte, ist eine `unique_id` doppelt oder kommen weniger als 3.500 Einträge heraus, bricht der Lauf ab.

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
