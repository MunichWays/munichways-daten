# Schema: MunichWays V21

Der Export in `v21/` erzeugt drei Dateien. Gleiche Eingaben ergeben byte-gleiche GeoJSON-Dateien.

## `MunichWays_V21.geojson`

Ein Feature je Eintrag der Masterliste. Enthalten sind alle Münchner Einträge (`MunichWays_ID` beginnt mit
`LHM`) und außerhalb Münchens alle Einträge, die im IST-Netz oder im ZIEL-Netz stehen.

- **`id`** ist die `unique_id`. Nur sie ist fest: Die `MunichWays_ID` enthält Bezirk und Streckennummer und kann sich ändern.
- **Geometrie:** `MultiLineString` aus der aktuellen OSM-Geometrie. Teil i ist der Weg `osm_ids[i]`.
- **Leere Werte fehlen**, sie stehen nicht als `""` in der Datei.
- Merkmale aus OSM (Oberfläche, Breite …) sind nicht enthalten.

| Eigenschaft | Inhalt | Spalte der Masterliste |
|---|---|---|
| `unique_id` | feste Nummer | `unique_id` |
| `munichways_id` | lesbare ID | `MunichWays_ID` |
| `munichways_netz_ist` | `Hauptstrecke`, `Bezirksstrecke` | aus `Strecken_IST` und `Bezirksnetz_IST` |
| `munichways_strecken_ist` | Liste der Hauptstrecken heute | `Strecken_IST` |
| `munichways_netz_ziel` | `IR II`, `IR III` | `Netz_ZIEL` |
| `munichways_strecken_ziel` | Liste der Strecken im ZIEL-Netz | `Strecken_ZIEL` |
| `munichways_name` | Name | `Name` |
| `munichways_color` | grün, gelb, rot, schwarz, grau | `Farbe` |
| `munichways_happy_bike_level` | Bewertung in Worten | `Happy_Bike_Level` |
| `munichways_current` | Situation heute | `IST_Situation` |
| `munichways_target` | Maßnahmen | `SOLL_Massnahmen` |
| `munichways_description` | Beschreibung | `Beschreibung` |
| `munichways_status_implementation` | Stand der Umsetzung | `Status_Umsetzung` |
| `munichways_neuralgic_point` | z. B. Geheimtipp | `Neuralgischer_Punkt` |
| `munichways_measure_category_link` | Kategorie als HTML-Link | `Massnahmen_Kategorie_Link` |
| `munichways_district_link` | Bezirk als HTML-Link | `Bezirk_Link` |
| `munichways_links` | Links | `Links`, `Karten_Links` |
| `munichways_mapillary_link` | Foto | `Mapillary_Link` |
| `osm_ids` | OSM-Wege, aufsteigend | Zuordnungen in Google Drive |

**Gegenüber der V20 entfallen** `munichways_mw_rv_route` (Premium/Standard), `munichways_net_type_plan`,
`munichways_net_type_target` und `munichways_route_link`. An ihre Stelle treten die getrennten Felder für IST und ZIEL.
Den Link einer Hauptstrecke liefert `Hauptstrecken.geojson`.

## `Hauptstrecken.geojson`

Ein Feature je Hauptstrecke im IST-Netz mit `name`, `number`, `link` und ihrem festgelegten Verlauf als `MultiLineString`.

Der Verlauf steht in `v21/hauptstrecken_verlauf.json` und nicht in den Einträgen: OSM-Wege reichen oft über die
Strecke hinaus, und für einzelne Stücke gibt es keinen Eintrag. Name, Nummer und Link kommen aus dem Blatt `Hauptstrecken`.
Fehlt zu einer Hauptstrecke der Verlauf oder umgekehrt, bricht der Lauf ab.

Der Export legt den Verlauf bei jedem Lauf auf die aktuellen OSM-Wege. Teil i der Geometrie liegt auf dem Weg
`osm_ids[i]`, in Fahrtreihenfolge. Es ist nur das benutzte Stück des Wegs. Steht dort `null`, gibt es an der Stelle
keinen passenden Weg; der Verlauf bleibt trotzdem durchgehend. Hat eine Fahrbahn einen eigenen Radweg
(`cycleway=separate` oder `bicycle=use_sidepath`), liegt der Verlauf auf diesem Radweg.
Vorrang hat immer ein Weg mit `class:bicycle`: Liegt er höchstens 25 m neben einem unbewerteten, geht der Verlauf über den bewerteten.
Ausnahmen von beiden Regeln stehen in `v21/hauptstrecken_feste_wege.json`.

## `MunichWays_V21.report.json`

Datum, sha256, Zählungen, `problems` (Fehler in der Masterliste, z. B. unbekannter Streckenname),
`missingWays` (OSM-Wege, die es nicht mehr gibt), `entriesWithoutExistingWay` und
`metresWithoutWay` (Meter je Hauptstrecke ohne OSM-Weg; steigt der Wert, hat sich dort in OSM etwas geändert).
