"""Ersetzt den Inhalt der festen Drive-Dateien durch die neu erzeugten Listen.

    python listen/upload_listen.py --nur-pruefen   # prüft Zugang und Dateien, ändert nichts
    python listen/upload_listen.py

Die Datei-IDs in drive.toml bleiben gleich, damit alle Links weiter funktionieren.
Zugang: Umgebungsvariable GOOGLE_DRIVE_UPLOAD_SERVICE_ACCOUNT_JSON.
"""
import argparse
import hashlib
import json
import os
import time
import tomllib
from pathlib import Path

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
DATEI = "https://www.googleapis.com/drive/v3/files/"
INHALT = "https://www.googleapis.com/upload/drive/v3/files/"
VERSUCHE = 4


def anmelden(zugang):
    from google.auth.transport.requests import AuthorizedSession
    from google.oauth2 import service_account
    return AuthorizedSession(service_account.Credentials.from_service_account_info(
        json.loads(zugang), scopes=["https://www.googleapis.com/auth/drive"]))


def anfrage(sitzung, methode, adresse, warte=time.sleep, **optionen):
    """Wiederholt bei vorübergehenden Störungen; mehrfaches Ersetzen schadet nicht."""
    for versuch in range(1, VERSUCHE + 1):
        antwort = sitzung.request(methode, adresse, timeout=60, **optionen)
        if antwort.ok:
            return antwort.json()
        if versuch == VERSUCHE or not (antwort.status_code == 429 or antwort.status_code >= 500):
            raise RuntimeError(f"Google Drive antwortet mit Fehler {antwort.status_code}")
        warte(5 * 2 ** versuch)


def lies_listen(ordner, ids):
    """Es muss genau die erwarteten Dateien geben, sonst wird nichts hochgeladen."""
    if len(set(ids.values())) != len(ids):
        raise ValueError("Doppelte Drive-ID in drive.toml")
    listen = {p.name: p.read_bytes() for p in Path(ordner).glob("*.xlsx")}
    if set(listen) != set(ids):
        raise ValueError(f"Fehlende Listen: {sorted(set(ids) - set(listen))}, "
                         f"Listen ohne Drive-ID: {sorted(set(listen) - set(ids))}")
    return listen


def pruefe_ziele(sitzung, ids):
    for name, nummer in ids.items():
        ziel = anfrage(sitzung, "GET", DATEI + nummer, params={
            "fields": "name,mimeType,trashed,capabilities(canEdit)", "supportsAllDrives": "true"})
        if ziel["name"] != name or ziel["mimeType"] != XLSX:
            raise ValueError(f"Drive-Datei passt nicht zu {name}: {ziel['name']}, {ziel['mimeType']}")
        if ziel["trashed"]:
            raise ValueError(f"Drive-Datei liegt im Papierkorb: {name}")
        if not ziel["capabilities"]["canEdit"]:
            raise ValueError(f"Kein Schreibrecht in Drive: {name}")


def ersetze(sitzung, nummer, name, inhalt):
    neu = anfrage(sitzung, "PATCH", INHALT + nummer, data=inhalt, headers={"Content-Type": XLSX}, params={
        "uploadType": "media", "fields": "id,md5Checksum", "supportsAllDrives": "true"})
    if neu["id"] != nummer or neu["md5Checksum"] != hashlib.md5(inhalt).hexdigest():
        raise RuntimeError(f"Inhalt in Drive stimmt nach dem Hochladen nicht: {name}")


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--ordner", default="data/listen")
    p.add_argument("--nur-pruefen", action="store_true", help="nichts ändern")
    a = p.parse_args(argv)
    zugang = os.environ.get("GOOGLE_DRIVE_UPLOAD_SERVICE_ACCOUNT_JSON")
    if not zugang:
        raise SystemExit("GOOGLE_DRIVE_UPLOAD_SERVICE_ACCOUNT_JSON fehlt")
    ids = tomllib.loads((Path(__file__).parent / "drive.toml").read_text(encoding="utf-8"))["dateien"]
    listen = lies_listen(a.ordner, ids)
    sitzung = anmelden(zugang)
    pruefe_ziele(sitzung, ids)
    print(f"{len(ids)} Drive-Dateien geprüft")
    if a.nur_pruefen:
        return
    for name, nummer in ids.items():
        ersetze(sitzung, nummer, name, listen[name])
        print(f"aktualisiert: {name}")


if __name__ == "__main__":
    main()
