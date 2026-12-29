"""Erzeugt Excel-Auszüge aus der MunichWays Masterliste.

    python listen/build_listen.py --bezirk BA22 --ausgabe data/listen
    python listen/build_listen.py --quelle masterliste.xlsx --ausgabe data/listen

In die Dateien kommen nur die Spalten aus SPALTEN. Interne Spalten sind
zusätzlich gesperrt, siehe VERBOTEN.
"""
import argparse
import datetime
import html
import io
import re
import tomllib
import urllib.request
from pathlib import Path

import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

VERBOTEN = {"interne_Vermerke", "Wer_trackt"}
BENOETIGT = {
    "unique_id", "MunichWays_ID", "Name", "IST_Situation", "SOLL_Massnahmen",
    "Massnahmen_Kategorie", "Farbe", "Happy_Bike_Level", "Beschreibung",
    "Mapillary_Link", "Links", "Bezirk_Nummer", "Bezirk_Region", "Bezirk_Name",
    "Strecke", "Status_Umsetzung", "Realisierung", "Neuralgischer_Punkt",
    "Prio_Gesamt",
}
STATUS_TEXT = {
    "in_Umsetzung_BAU": "in Bau",
    "umgesetzt_allgemein": "umgesetzt",
    "umgesetzt_nach_REM": "umgesetzt nach Radentscheid",
}
UEBERSICHT = "https://www.munichways.de/umsetzung/massnahmen/"
# Hintergrund und Schrift je Farbe der Masterliste
FARBEN = {
    "grün": ("C6E0B4", "000000"), "gelb": ("FFE699", "000000"),
    "rot": ("F4B0A8", "000000"), "schwarz": ("404040", "FFFFFF"),
    "grau": ("D9D9D9", "000000"),
}
# Standardbild ohne Bezug zum Ort
PLATZHALTER_FOTO = "211265577336913"
# Allgemeine Links, die bei vielen Einträgen gleich sind
ALLGEMEINE_LINKS = re.compile(
    r"unsere-radlvorrang-strecken|radlvorrang-netz-infrastru|infrastruktur-elemente|"
    r"komoot\.(de|com)/(de-de/)?user/munichways|t1p\.de/|munichways\.de/listen?(-|/|$)", re.I)

BLAU = "1F4E79"
RAND = Border(bottom=Side(style="thin", color="BFBFBF"))


def text(wert):
    """Zellinhalt als sauberer Text; '-' und Fehlerwerte gelten als leer."""
    if wert is None:
        return ""
    t = re.sub(r"\s+", " ", html.unescape(str(wert))).strip()
    return "" if t == "-" or t.startswith("#") else t


def ohne_html(wert):
    """Text ohne Bilder und Links; für die Karte gedachtes HTML ist in Excel nur störend."""
    return text(re.sub(r"<a\s.*?</a>|<[a-zA-Z/][^>]*>", " ", str(wert or ""), flags=re.S | re.I))


def strecke(wert):
    teile = [t.strip() for t in text(wert).split("|-|")]
    return ", ".join(t for t in teile if t and not t.startswith("-")
                     and t.replace("_", "-").lower() != "nicht-mw-ist")


def foto(wert):
    t = text(wert)
    return t if t.startswith("http") and PLATZHALTER_FOTO not in t else ""


def link(wert):
    """Erster Link mit Bezug zur Maßnahme als (Adresse, Text)."""
    for m in re.finditer(r'<a\s[^>]*href="([^"]+)"[^>]*>(.*?)</a>', str(wert or ""), re.S | re.I):
        adresse = html.unescape(m[1]).strip()
        name = text(re.sub(r"<[^>]+>", " ", m[2]))
        if adresse.startswith("http") and name and not ALLGEMEINE_LINKS.search(adresse):
            return adresse, name
    return None


def lade(quelle, konfig):
    if str(quelle).startswith("http"):
        with urllib.request.urlopen(quelle, timeout=120) as antwort:
            quelle = io.BytesIO(antwort.read())
    mappe = openpyxl.load_workbook(quelle, read_only=True, data_only=True)
    zeilen = mappe[konfig["quelle"]["blatt"]].iter_rows(values_only=True)
    kopf = next(zeilen)
    roh = [dict(zip(kopf, z)) for z in zeilen]
    eintraege = [e for e in roh if isinstance(e.get("unique_id"), (int, float)) and text(e.get("Name"))
                 and "ENDE" not in str(e.get("Sortierung") or "")]
    kategorien = {}
    for name, _id, _zustaendig, adresse, *_ in mappe["Hilfsformeln"].iter_rows(
            min_row=2, min_col=23, max_col=27, values_only=True):
        if name:
            adresse = adresse or UEBERSICHT
            if "/infrastruktur-elemente" in adresse:
                adresse = UEBERSICHT
            kategorien[name] = adresse
    pruefe(kopf, eintraege, konfig)
    return eintraege, kategorien


def pruefe(kopf, eintraege, konfig):
    """Bricht ab, bevor eine fehlerhafte Liste entsteht."""
    fehlt = BENOETIGT - set(kopf)
    if fehlt:
        raise ValueError(f"Spalten fehlen in der Masterliste: {sorted(fehlt)}")
    if len(eintraege) < konfig["quelle"]["mindestens"]:
        raise ValueError(f"Nur {len(eintraege)} Einträge gelesen, da stimmt etwas nicht")
    ids = [e["unique_id"] for e in eintraege]
    if len(ids) != len(set(ids)):
        raise ValueError("Doppelte unique_id in der Masterliste")
    bekannt = {s for liste in konfig["status"].values() for s in liste} | {"bereits OK", "durchschnittlich", "abgelehnt"}
    fremd = {str(e["Status_Umsetzung"]) for e in eintraege} - bekannt
    if fremd:
        raise ValueError(f"Unbekannter Status: {sorted(fremd)}")
    ohne = [int(e["unique_id"]) for e in eintraege if not isinstance(e["Prio_Gesamt"], (int, float))]
    if ohne:
        raise ValueError(f"Einträge ohne Prio_Gesamt: {ohne[:10]}")


def aufbereiten(e, kategorien, rang=None):
    kategorie = text(e["Massnahmen_Kategorie"])
    jahr = e["Realisierung"]
    return {
        "Rang": rang,
        "Straße / Ort": text(e["Name"]),
        "Stadtbezirk": f'{text(e["Bezirk_Nummer"])} {text(e["Bezirk_Name"])}'.strip(),
        "Heute": ohne_html(e["IST_Situation"]),
        "Vorgeschlagene Maßnahme": ohne_html(e["SOLL_Massnahmen"]),
        "Maßnahmen-Kategorie": (kategorien.get(kategorie, UEBERSICHT), kategorie) if kategorie else None,
        "Status": STATUS_TEXT.get(e["Status_Umsetzung"], text(e["Status_Umsetzung"])),
        "Bewertung heute": text(e["Happy_Bike_Level"]),
        "Beschreibung": ohne_html(e["Beschreibung"]),
        "Hinweis": text(e["Neuralgischer_Punkt"]),
        "Strecke": strecke(e["Strecke"]),
        "Foto": (foto(e["Mapillary_Link"]), "Foto ansehen") if foto(e["Mapillary_Link"]) else None,
        "Mehr dazu": link(e["Links"]) or link(e.get("Karten_Links")),
        "Jahr": int(jahr) if isinstance(jahr, (int, float)) and jahr < 2099 else None,
        "Priorität": round(e["Prio_Gesamt"]),
        "ID": int(e["unique_id"]),
        "_farbe": text(e["Farbe"]).lower(),
    }


# Spalte: Breite in Zeichen
SPALTEN = {
    "top": {"Rang": 6, "Straße / Ort": 28, "Heute": 44, "Vorgeschlagene Maßnahme": 40,
            "Maßnahmen-Kategorie": 30, "Status": 12, "Foto": 13},
    "offen": {"Rang": 10, "Straße / Ort": 28, "Heute": 40, "Vorgeschlagene Maßnahme": 38, "Maßnahmen-Kategorie": 30,
              "Status": 12, "Bewertung heute": 20, "Beschreibung": 64, "Hinweis": 14, "Strecke": 24,
              "Foto": 13, "Mehr dazu": 40, "Priorität": 13, "ID": 8},
    "erreicht": {"Straße / Ort": 28, "Heute": 44, "Status": 18, "Jahr": 10, "Bewertung heute": 20,
                 "Foto": 13, "ID": 8},
}


def spalten_fuer(art, liste):
    """Stadtweite Listen zeigen den Stadtbezirk, Kategorie-Listen brauchen die Kategorie nicht."""
    spalten = {}
    for name, breite in SPALTEN[art].items():
        if name == "Maßnahmen-Kategorie" and liste.get("kategorie"):
            continue
        spalten[name] = breite
        if name == "Straße / Ort" and not liste.get("je_bezirk"):
            spalten["Stadtbezirk"] = 26
    return spalten


MITTIG = {"Rang", "Status", "Bewertung heute", "Jahr", "Priorität", "ID", "Foto"}


def setze(zelle, wert):
    """Schreibt Text immer als Text, nie als Formel."""
    zelle.value = wert
    if isinstance(wert, str):
        zelle.data_type = "s"


def tabelle(blatt, titel, untertitel, spalten, zeilen, leer, filter_an=True):
    if VERBOTEN & set(spalten):
        raise ValueError("Interne Spalte in der Ausgabe")
    for i, (name, breite) in enumerate(spalten.items(), 1):
        z = blatt.cell(1, i)
        setze(z, name)
        z.font = Font(name="Arial", size=10, bold=True, color="FFFFFF")
        z.fill = PatternFill("solid", fgColor=BLAU)
        z.alignment = Alignment(horizontal="center" if name in MITTIG else "left", vertical="center")
        blatt.column_dimensions[get_column_letter(i)].width = breite
    blatt.row_dimensions[1].height = 20
    for r, zeile in enumerate(zeilen, 2):
        hoehe = 1
        for i, (name, breite) in enumerate(spalten.items(), 1):
            wert, z = zeile[name], blatt.cell(r, i)
            adresse = None
            if isinstance(wert, tuple):
                adresse, wert = wert
            setze(z, wert if wert != "" else None)
            z.font = Font(name="Arial", size=10, bold=name in ("Rang", "Straße / Ort"))
            if adresse:
                z.hyperlink = adresse
                z.font = Font(name="Arial", size=10, color="0563C1", underline="single")
            if name == "Bewertung heute" and zeile["_farbe"] in FARBEN:
                grund, schrift = FARBEN[zeile["_farbe"]]
                z.fill = PatternFill("solid", fgColor=grund)
                z.font = Font(name="Arial", size=10, color=schrift)
            z.alignment = Alignment(horizontal="center" if name in MITTIG else "left", vertical="top", wrap_text=True)
            z.border = RAND
            hoehe = max(hoehe, zeilenzahl(str(wert or ""), breite))
        blatt.row_dimensions[r].height = min(400, 13.5 * hoehe + 5)
    if not zeilen:
        setze(blatt["A2"], leer)
        blatt["A2"].font = Font(name="Arial", size=10, italic=True)
    elif filter_an:
        blatt.auto_filter.ref = f"A1:{get_column_letter(len(spalten))}{1 + len(zeilen)}"
    # Nur die Überschriften fixieren: Fixierte Spalten würden am Handy den ganzen Bildschirm füllen
    blatt.freeze_panes = "A2"
    blatt.sheet_view.showGridLines = False
    druck(blatt, "1:1")
    blatt.page_margins.top = 0.8
    blatt.oddHeader.left.text = f"{titel} – {untertitel}"


def zeilenzahl(t, breite):
    """Schätzt die Zeilen nach dem Umbruch, denn Excel passt die Höhe hier nicht selbst an."""
    zeilen, laenge = 1, 0
    for wort in t.split(" "):
        if laenge and laenge + 1 + len(wort) > breite:
            zeilen, laenge = zeilen + 1, len(wort)
        else:
            laenge += len(wort) + (1 if laenge else 0)
    return zeilen


def druck(blatt, kopfzeile=None, seiten=0):
    blatt.page_setup.orientation = "landscape"
    blatt.page_setup.paperSize = 9
    blatt.page_setup.fitToWidth = 1
    blatt.page_setup.fitToHeight = seiten
    blatt.sheet_properties.pageSetUpPr = openpyxl.worksheet.properties.PageSetupProperties(fitToPage=True)
    blatt.page_margins.left = blatt.page_margins.right = 0.4
    blatt.page_margins.top = blatt.page_margins.bottom = 0.5
    if kopfzeile:
        blatt.print_title_rows = kopfzeile
    blatt.oddFooter.left.text = "MunichWays – www.munichways.de"
    blatt.oddFooter.right.text = "Seite &P von &N"


def erklaerung(blatt, titel, stand, liste, thema):
    kategorie = liste.get("kategorie")
    if liste.get("je_bezirk"):
        auswahl = "Alle Abschnitte und Kreuzungen im Stadtbezirk"
    elif kategorie:
        auswahl = f"Alle Abschnitte und Kreuzungen in München mit der Maßnahmen-Kategorie „{kategorie}“"
    else:
        auswahl = f"Die {liste['anzahl']} wichtigsten Abschnitte und Kreuzungen in München"
    if kategorie:
        kategorie_text = [
            (f"Diese Liste gehört zur Kategorie „{kategorie}“. Das ist die Art der Maßnahme, "
             "die hier am schnellsten hilft.", None, None),
            (f"Seite zur Kategorie „{kategorie}“", thema, None)]
    else:
        kategorie_text = [
            ("Die Art der Maßnahme, die hier am schnellsten hilft, zum Beispiel „ebener Radweg“. "
             "Der Link in der Tabelle führt zur Seite der Kategorie mit Beispielen und Hintergrund. "
             "„alle Infrastruktur-Elemente“ heißt: noch keiner einzelnen Kategorie zugeordnet.", None, None)]
    zeilen = [
        (titel, None, "titel"),
        (f"Stand: {stand}", None, None),
        ("Woher kommen die Daten?", None, "kopf"),
        ("Die Liste ist ein Auszug aus der Masterliste von MunichWays. Ehrenamtliche pflegen sie. "
         "Sie enthält unsere Vorschläge und ist keine amtliche Planung. "
         "Die Situation vor Ort kann sich inzwischen geändert haben.", None, None),
        ("Welche Strecken stehen in der Liste?", None, "kopf"),
        (auswahl + ", bei denen eine Verbesserung offen, beantragt, beschlossen "
         "oder in Bau ist. Abschnitte ohne offene Verbesserung sind nicht enthalten.", None, None),
        ("Vorgeschlagene Maßnahme", None, "kopf"),
        ("Unser Vorschlag für genau diesen Abschnitt oder diese Kreuzung. "
         "Oft steht dort eine kurzfristige und eine langfristige Lösung.", None, None),
        ("Maßnahmen-Kategorie", None, "kopf"),
        *kategorie_text,
        ("Übersicht der Maßnahmen-Kategorien", UEBERSICHT, None),
        ("Rang und Priorität", None, "kopf"),
        ("Rang 1 ist aus unserer Sicht am wichtigsten. Je kleiner die Zahl bei Priorität, desto wichtiger. "
         "Eingerechnet sind Sicherheit, Zeitgewinn, Machbarkeit und die Bedeutung im Radnetz.", None, None),
        ("Bewertung heute", None, "kopf"),
        ("So bewerten wir den heutigen Zustand für Radfahrende:", None, None),
        ("gemütlich", None, "grün"), ("durchschnittlich", None, "gelb"), ("stressig", None, "rot"),
        ("sehr stressig", None, "schwarz"), ("Plan/Lücke: Weg fehlt noch", None, "grau"),
        ("Bewertungskriterien für Radwege", "https://www.munichways.de/berwertungskriterien-radwege/", None),
        ("Hinweis", None, "kopf"),
        ("Ein neuralgischer Punkt ist eine besonders wichtige oder schwierige Stelle im Radnetz. "
         "Ein Geheimtipp ist eine angenehme Strecke, die wenige kennen.", None, None),
        ("Weitere Links", None, "kopf"),
        ("Karte: Status der Umsetzung", "https://www.munichways.de/karte-status-umsetzung/", None),
        ("Beispiele für Anträge", "https://www.munichways.de/beispielantraege/", None),
        ("Kontakte zu den Bezirksausschüssen", "https://www.munichways.de/bezirksausschuesse/", None),
        ("Fehler gefunden oder etwas hat sich geändert?", None, "kopf"),
        ("Bitte schreibt uns mit der ID aus der letzten Spalte. Änderungen in dieser Datei erreichen uns nicht, "
         "denn sie wird automatisch neu erzeugt.", None, None),
        ("Kontakt zu MunichWays", "https://www.munichways.de/ueber-uns/kontakt/", None),
    ]
    blatt.column_dimensions["A"].width = 60
    for r, (inhalt, adresse, art) in enumerate(zeilen, 1):
        z = blatt.cell(r, 1)
        setze(z, inhalt)
        z.font = Font(name="Arial", size=11)
        z.alignment = Alignment(wrap_text=True, vertical="center")
        hoehe = 16 * zeilenzahl(inhalt, 56) + 2
        if art == "titel":
            z.font, hoehe = Font(name="Arial", size=14, bold=True, color=BLAU), 20 * zeilenzahl(inhalt, 42) + 4
        elif art == "kopf":
            z.font, hoehe = Font(name="Arial", size=11, bold=True, color=BLAU), 28
            z.alignment = Alignment(vertical="bottom")
        elif art in FARBEN:
            grund, schrift = FARBEN[art]
            z.fill, z.font = PatternFill("solid", fgColor=grund), Font(name="Arial", size=11, color=schrift)
        elif adresse:
            z.hyperlink = adresse
            z.font = Font(name="Arial", size=11, color="0563C1", underline="single")
        blatt.row_dimensions[r].height = hoehe
    blatt.sheet_view.showGridLines = False
    druck(blatt, seiten=1)
    blatt.page_setup.orientation = "portrait"


def sortiert(eintraege):
    return sorted(eintraege, key=lambda e: (e["Prio_Gesamt"], text(e["Name"]).lower(), e["unique_id"]))


def baue(titel, eintraege, kategorien, konfig, stand, liste):
    kategorie = liste.get("kategorie")
    if kategorie:
        if kategorie not in kategorien:
            raise ValueError(f"Kategorie unbekannt: {kategorie}")
        eintraege = [e for e in eintraege if text(e["Massnahmen_Kategorie"]) == kategorie]
    offen = sortiert(e for e in eintraege if e["Status_Umsetzung"] in konfig["status"]["offen"])
    erreicht = sorted((e for e in eintraege if e["Status_Umsetzung"] in konfig["status"]["erreicht"]),
                      key=lambda e: text(e["Name"]).lower())
    gesamt, anzahl = len(offen), liste.get("anzahl")
    if anzahl:
        offen = offen[:anzahl]
    if not offen and not liste.get("je_bezirk"):
        raise ValueError(f"Liste ist leer: {titel}")
    offen = [aufbereiten(e, kategorien, i) for i, e in enumerate(offen, 1)]
    erreicht = [aufbereiten(e, kategorien) for e in erreicht]
    mappe = openpyxl.Workbook()
    b = mappe.active
    b.title = "Top 10"
    tabelle(b, titel, f"Die 10 wichtigsten von {gesamt} offenen Maßnahmen. Stand {stand}. "
            "Vorschläge von MunichWays.", spalten_fuer("top", liste), offen[:10],
            "Keine offenen Maßnahmen.", filter_an=False)
    b.page_setup.fitToHeight = 1
    if anzahl:
        name, unter = f"Top {anzahl}", f"Die {len(offen)} wichtigsten von {gesamt} offenen Maßnahmen. Stand {stand}."
    else:
        name, unter = "Offene Maßnahmen", f"{gesamt} offene Maßnahmen, die wichtigsten zuerst. Stand {stand}."
    tabelle(mappe.create_sheet(name), titel, unter, spalten_fuer("offen", liste), offen, "Keine offenen Maßnahmen.")
    if not anzahl:
        tabelle(mappe.create_sheet("Erreicht"), titel,
                f"{len(erreicht)} umgesetzte Maßnahmen. Stand {stand}.", spalten_fuer("erreicht", liste), erreicht,
                "Noch keine umgesetzte Maßnahme eingetragen.")
    erklaerung(mappe.create_sheet("Erklärung"), titel, stand, liste, kategorien.get(kategorie))
    mappe.properties.creator = "MunichWays"
    mappe.properties.title = titel
    return mappe


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--quelle", help="Excel-Datei statt der Online-Masterliste")
    p.add_argument("--ausgabe", default="data/listen")
    p.add_argument("--bezirk", help="nur diesen Bezirk erzeugen, z. B. BA22")
    a = p.parse_args(argv)
    konfig = tomllib.loads((Path(__file__).parent / "listen.toml").read_text(encoding="utf-8"))
    eintraege, kategorien = lade(a.quelle or konfig["quelle"]["url"], konfig)
    stand = datetime.date.today().strftime("%d.%m.%Y")
    ziel = Path(a.ausgabe)
    ziel.mkdir(parents=True, exist_ok=True)
    fertig = []
    for liste in konfig["liste"]:
        passend = [e for e in eintraege if text(e["Bezirk_Region"]).startswith(liste.get("nur_region", ""))]
        gruppen = sorted({(e["Bezirk_Nummer"], e["Bezirk_Name"]) for e in passend}) if liste.get("je_bezirk") else [("", "")]
        for nummer, name in gruppen:
            if a.bezirk and nummer != a.bezirk:  # überspringt auch die stadtweiten Listen
                continue
            felder = {"bezirk": nummer, "bezirk_name": name}
            auswahl = [e for e in passend if not nummer or e["Bezirk_Nummer"] == nummer]
            datei = ziel / re.sub(r"\s+", "-", liste["datei"].format(**felder))
            baue(liste["titel"].format(**felder), auswahl, kategorien, konfig, stand, liste).save(datei)
            fertig.append(datei)
            print(datei)
    if not fertig:
        raise SystemExit(f"Keine Liste erzeugt, Bezirk {a.bezirk} unbekannt")


if __name__ == "__main__":
    main()
