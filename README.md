# munichways-daten

Erzeugt jede Woche automatisch die München-Karten des MunichWays
RadlVorrang-Netzes und Dateien mit nützlichen Orten (POIs) für die MunichWays App.
Teil der [MunichWays-Übersicht](https://github.com/MunichWays).

*English: weekly GitHub Actions pipeline that turns the MunichWays V20 GeoJSON
into thematic map layers and exports drinking water, toilets and bike repair
stations from OpenStreetMap.*

## Worum geht es

Grundlage ist die Datei `IST_RadlVorrangNetz_MunichWays_V20.geojson`, die das
Repository [masterliste](https://github.com/MunichWays/masterliste) jeden Sonntag
auf dem Webspace `https://www.munichways.de/App/` veröffentlicht. Daraus
entstehen thematische Karten-Ebenen, die auf der Website unter
[Unsere Karten](https://www.munichways.de/unsere-karten/) verwendet werden.
Seit 2026 läuft das ohne die frühere Carto-/PostgreSQL-Datenbank.

| Skript | Ergebnis in `data/` |
|---|---|
| `build_all_radlvorrangnetz_ist.py` | `ALL_RadlVorrangNetz_Ist.geojson`: alle bewerteten Strecken |
| `build_nur_radlvorrangnetz_ist.py` | `NUR_RadlVorrangNetz_Ist.geojson`: nur RadlVorrang-Routen |
| `build_status_umsetzung.py` | `Status_Umsetzung_Radentscheid.geojson` |
| `build_ziel_radlvorrangnetz.py` | `ZIEL_RadlVorrangNetz.geojson`: Zielnetz |
| `build_kat_markierungen.py` | `Kategorie_Markierungen.geojson` |
| `build_kat_fussverkehr_getrennt.py` | `Kategorie_Fussverkehr_Getrennt.geojson` |

Der POI-Export liest OpenStreetMap über die Overpass-API für Oberbayern:
Trinkwasserstellen (nur `drinking_water=yes`), öffentliche Toiletten und
Fahrrad-Reparaturstationen. Die App lädt sie von `App/poi/`.

## V21 (im Aufbau)

`v21/` baut eine schlanke Datei mit einem Feature je Masterliste-Eintrag und getrennten Angaben für
IST- und ZIEL-Netz, dazu `Hauptstrecken.geojson`. Der Workflow `v21.yml` läuft nur von Hand und
veröffentlicht nur mit gesetztem Haken. Mehr dazu in [v21/README.md](v21/README.md) und [schema/MunichWays_V21.md](schema/MunichWays_V21.md).

## Excel-Listen aus der Masterliste

`listen/build_listen.py` erzeugt aus der Masterliste (Google Sheet) 31 Excel-Listen
mit den offenen Maßnahmen: eine je Münchner Stadtbezirk, die Top 100 und fünf
Maßnahmen-Kategorien. Interne Spalten kommen nicht in die Listen.
Zu finden sind sie unter [munichways.de/listen](https://www.munichways.de/listen).

- `listen/listen.toml`: welche Listen es gibt.
- `listen/drive.toml`: feste Datei-ID in Google Drive je Liste.
- `listen/upload_listen.py`: ersetzt den Inhalt dieser Dateien. Die Links bleiben gleich.

Bei fehlenden Spalten, zu wenigen Einträgen, doppelter `unique_id`, unbekanntem
Status oder fehlender Priorität bricht der Lauf ab. Dann bleiben die bisherigen
Listen in Drive stehen.

**Neue Liste:** Block in `listen.toml` ergänzen, Datei einmal von Hand in den
Drive-Ordner `Download/Listen` laden und ihre ID in `drive.toml` eintragen.
Ändert sich ein Dateiname, muss er auch in Drive und `drive.toml` geändert werden.

## Lokal starten

Voraussetzungen: Python 3.11 oder neuer.

```sh
python -m venv .venv
. .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt -r listen/requirements.txt

mkdir -p data
curl -L -o data/IST_RadlVorrangNetz_MunichWays_V20.geojson \
  https://www.munichways.de/App/IST_RadlVorrangNetz_MunichWays_V20.geojson

python scripts/build_all_radlvorrangnetz_ist.py   # oder ein anderes Skript aus der Tabelle
python scripts/build_osm_drinking_water.py        # POIs, braucht Internet (Overpass)
python listen/build_listen.py --ausgabe data/listen   # Excel-Listen
python -m unittest discover -s tests              # Tests
```

Für lokale Läufe sind keine Zugangsdaten nötig. Hochladen kann nur der Workflow.

## Wo läuft es

| Workflow | Zeitplan | Ziel |
|---|---|---|
| `export.yml` (Build RadlVorrangNetz App GeoJSON) | montags 05:10 UTC (nach dem Lauf der Masterliste) und manuell | Webspace `App/`, datierte Kopien in `App/save/` |
| `osmexport.yml` (Export OSM POIs) | montags 03:30 UTC und manuell | Webspace `App/poi/`, Kopien in `App/save/` |
| `webspace.yml` (Webspace aufräumen) | manuell, ohne Haken nur auflisten | alte Kopien in `App/save/`: es bleiben 4 Wochen, dann die letzte je Monat (6 Monate) und je Jahr |
| `listen.yml` (Update Masterliste Excel lists) | montags 05:40 UTC und manuell, auf Wunsch nur als Prüfung | Google Drive, Ordner `Download/Listen` |

Der Upload der Karten und POIs läuft per FTP mit TLS auf das Webhosting von munichways.de. Die
Zugangsdaten (`FTP_SERVER`, `FTP_USERNAME`, `FTP_PASSWORD`) liegen als
Variablen und Secrets in den GitHub-Einstellungen der Organisation. Für Google
Drive dient das Secret `GOOGLE_DRIVE_UPLOAD_SERVICE_ACCOUNT_JSON`.

## Weiterführend

- Wiki: [GeoJSON-Datei erstellen](https://github.com/MunichWays/masterliste/wiki/GeoJSON-Datei-erstellen#v07-geojson-app-datei-erstellen)
- `scripts/old_radlvorrangnetz_app_v07.py`: früheres V07-Format der App-Datei
