import datetime
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "listen"))
import build_listen as bl

KONFIG = {"quelle": {"mindestens": 1},
          "status": {"offen": ["offen", "in_Umsetzung_BAU"], "erreicht": ["umgesetzt_nach_REM"]}}
BA = {"je_bezirk": True}
KATEGORIEN = {"Fahrrad Symbole": "https://example.org/symbole"}


def eintrag(nr, **felder):
    e = {k: "-" for k in bl.BENOETIGT}
    e.update(unique_id=nr, Name=f"Straße {nr}", Status_Umsetzung="offen", Prio_Gesamt=100, Farbe="rot",
             Realisierung=2030, Happy_Bike_Level="stressig", Massnahmen_Kategorie="Fahrrad Symbole")
    e.update(felder)
    return e


class Listen(unittest.TestCase):
    def test_reihenfolge_und_auswahl(self):
        m = bl.baue("T", [eintrag(1, Prio_Gesamt=90), eintrag(2, Prio_Gesamt=10),
                          eintrag(3, Status_Umsetzung="durchschnittlich"),
                          eintrag(4, Status_Umsetzung="umgesetzt_nach_REM")], KATEGORIEN, KONFIG, "1.1.2027", BA)
        b = m["Offene Maßnahmen"]
        self.assertEqual([b.cell(r, 2).value for r in (2, 3, 4)], ["Straße 2", "Straße 1", None])
        self.assertEqual(m["Erreicht"]["A2"].value, "Straße 4")

    def test_keine_internen_spalten(self):
        m = bl.baue("T", [eintrag(1, interne_Vermerke="GEHEIM", Wer_trackt="GEHEIM")], KATEGORIEN, KONFIG, "x", BA)
        self.assertFalse(any("GEHEIM" in str(c) for b in m for z in b.iter_rows(values_only=True) for c in z))

    def test_ueberschriften_bleiben_sichtbar(self):
        m = bl.baue("T", [eintrag(1)], KATEGORIEN, KONFIG, "x", BA)
        for name in ("Top 10", "Offene Maßnahmen", "Erreicht"):
            self.assertEqual(m[name].freeze_panes, "A2")
            self.assertIn("Straße / Ort", [c.value for c in m[name][1]])
        self.assertNotIn("Zuständig", [c.value for c in m["Offene Maßnahmen"][1]])

    def test_top_liste_hat_feste_laenge_und_bezirk(self):
        m = bl.baue("T", [eintrag(i, Bezirk_Nummer="BA01", Bezirk_Name="Altstadt") for i in range(1, 6)],
                    KATEGORIEN, KONFIG, "x", {"anzahl": 3})
        self.assertEqual(m.sheetnames, ["Top 10", "Top 3", "Erklärung"])
        self.assertEqual(m["Top 3"].max_row, 4)
        self.assertEqual(m["Top 3"]["C2"].value, "BA01 Altstadt")

    def test_kategorie_liste(self):
        eintraege = [eintrag(1), eintrag(2, Massnahmen_Kategorie="Brücke")]
        b = bl.baue("T", eintraege, KATEGORIEN, KONFIG, "x", {"kategorie": "Fahrrad Symbole"})["Offene Maßnahmen"]
        self.assertEqual(b.max_row, 2)
        self.assertNotIn("Maßnahmen-Kategorie", [c.value for c in b[1]])
        with self.assertRaises(ValueError):
            bl.baue("T", eintraege, KATEGORIEN, KONFIG, "x", {"kategorie": "Tippfehler"})

    def test_text_wird_nie_formel(self):
        m = bl.baue("T", [eintrag(1, Name="=1+1")], KATEGORIEN, KONFIG, "x", BA)
        self.assertEqual(m["Top 10"]["B2"].data_type, "s")

    def test_pruefung_bricht_ab(self):
        for fehler in ([eintrag(1), eintrag(1)], [eintrag(1, Status_Umsetzung="neu")],
                       [eintrag(1, Prio_Gesamt=None)], []):
            with self.assertRaises(ValueError):
                bl.pruefe(bl.BENOETIGT, fehler, KONFIG)
        with self.assertRaises(ValueError):
            bl.pruefe({"Name"}, [eintrag(1)], KONFIG)

    def test_kein_html_im_text(self):
        roh = 'Geplant.  <img src="x.jpg" /> <a href="https://a.de" target="_blank"> Link zu Wikipedia </a>'
        zeile = bl.aufbereiten(eintrag(1, IST_Situation=roh, Beschreibung=roh, SOLL_Massnahmen="Breite < 2 m"), KATEGORIEN)
        self.assertEqual((zeile["Heute"], zeile["Beschreibung"]), ("Geplant.", "Geplant."))
        self.assertEqual(zeile["Vorgeschlagene Maßnahme"], "Breite < 2 m")
        self.assertEqual(bl.ohne_html(None), "")

    def test_aufbereitung(self):
        self.assertEqual(bl.strecke("Radl-Stammstrecke|-|Nicht-MW-Ist"), "Radl-Stammstrecke")
        self.assertEqual(bl.strecke("Westring|-|nicht_MW_Ist"), "Westring")
        self.assertEqual(bl.strecke("-offen_Rad-Vorrang"), "")
        self.assertEqual(bl.foto("https://www.mapillary.com/app/?pKey=211265577336913"), "")
        self.assertEqual(bl.link('<a href="https://t1p.de/x">Top100</a><a href="https://a.de/1" target="_blank">Antrag</a>'),
                         ("https://a.de/1", "Antrag"))
        for allgemein in ("liste-top100", "liste-ba22", "listen"):
            self.assertIsNone(bl.link(f'<a href="https://www.munichways.de/{allgemein}">Liste</a>'))
        self.assertIsNone(bl.link("-"))
        self.assertIsNone(bl.aufbereiten(eintrag(1, Realisierung=2099), KATEGORIEN)["Jahr"])


if __name__ == "__main__":
    unittest.main()
