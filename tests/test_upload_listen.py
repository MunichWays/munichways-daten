import hashlib
import sys
import tempfile
import tomllib
import unittest
from pathlib import Path

LISTEN = Path(__file__).resolve().parents[1] / "listen"
sys.path.insert(0, str(LISTEN))
import upload_listen as ul


class Antwort:
    def __init__(self, status, daten=None):
        self.status_code, self.ok, self.daten = status, status < 400, daten

    def json(self):
        return self.daten


class Sitzung:
    def __init__(self, *antworten):
        self.antworten, self.anfragen = list(antworten), []

    def request(self, methode, adresse, **optionen):
        self.anfragen.append((methode, adresse, optionen))
        return self.antworten.pop(0)


def ziel(**felder):
    return Antwort(200, {"name": "a.xlsx", "mimeType": ul.XLSX, "trashed": False,
                         "capabilities": {"canEdit": True}, **felder})


class Upload(unittest.TestCase):
    def test_drive_toml(self):
        ids = tomllib.loads((LISTEN / "drive.toml").read_text(encoding="utf-8"))["dateien"]
        self.assertEqual((len(ids), len(set(ids.values()))), (31, 31))

    def test_dateien_muessen_genau_passen(self):
        with tempfile.TemporaryDirectory() as ordner:
            Path(ordner, "a.xlsx").write_bytes(b"x")
            self.assertEqual(ul.lies_listen(ordner, {"a.xlsx": "1"}), {"a.xlsx": b"x"})
            for ids in ({}, {"a.xlsx": "1", "b.xlsx": "2"}, {"b.xlsx": "1"}):
                with self.assertRaises(ValueError):
                    ul.lies_listen(ordner, ids)

    def test_ziele(self):
        ul.pruefe_ziele(Sitzung(ziel()), {"a.xlsx": "1"})
        for falsch in ({"name": "b.xlsx"}, {"mimeType": "text/html"}, {"trashed": True},
                       {"capabilities": {"canEdit": False}}):
            with self.assertRaises(ValueError):
                ul.pruefe_ziele(Sitzung(ziel(**falsch)), {"a.xlsx": "1"})

    def test_ersetzt_inhalt_der_festen_datei(self):
        gut = {"id": "1", "md5Checksum": hashlib.md5(b"x").hexdigest()}
        s = Sitzung(Antwort(200, gut))
        ul.ersetze(s, "1", "a.xlsx", b"x")
        self.assertEqual(s.anfragen[0][:2], ("PATCH", ul.INHALT + "1"))
        with self.assertRaises(RuntimeError):
            ul.ersetze(Sitzung(Antwort(200, {**gut, "md5Checksum": "falsch"})), "1", "a.xlsx", b"x")

    def test_wiederholung_nur_bei_stoerung(self):
        pausen = []
        s = Sitzung(Antwort(503), Antwort(429), Antwort(200, {"ok": 1}))
        self.assertEqual(ul.anfrage(s, "GET", "u", warte=pausen.append), {"ok": 1})
        self.assertEqual(len(pausen), 2)
        s = Sitzung(Antwort(403))
        with self.assertRaises(RuntimeError):
            ul.anfrage(s, "GET", "u", warte=pausen.append)
        self.assertEqual(len(s.anfragen), 1)


if __name__ == "__main__":
    unittest.main()
