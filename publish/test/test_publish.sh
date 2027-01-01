#!/usr/bin/env bash
# Tests the publishing scripts against a local FTP server with TLS, a local web server
# and a stand-in for gh. Needs lftp, jq, curl, openssl and python3 with pyftpdlib + pyopenssl.
set -euo pipefail
cd "$(dirname "$0")/.."

work="$(mktemp -d)"
trap 'kill $(jobs -p) 2>/dev/null || true; rm -rf "$work"' EXIT
fail() { echo "FEHLER: $1"; tail -n 20 "$work"/*.log 2>/dev/null; exit 1; }

# --- FTP ---------------------------------------------------------------------------------
mkdir -p "$work"/{home,ftp,upload}
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost -addext subjectAltName=DNS:localhost \
  -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
cat "$work/key.pem" "$work/cert.pem" > "$work/both.pem"
echo "set ssl:ca-file $work/cert.pem" > "$work/home/.lftprc"
python3 - "$work" > "$work/ftp.log" 2>&1 <<'PY' &
import logging, sys
from pyftpdlib.authorizers import DummyAuthorizer
from pyftpdlib.handlers import TLS_FTPHandler
from pyftpdlib.servers import FTPServer
logging.basicConfig(level=logging.DEBUG)
users = DummyAuthorizer()
users.add_user('user', 'geheim-123', sys.argv[1] + '/ftp', perm='elradfmwMT')
class Handler(TLS_FTPHandler):
    certfile = sys.argv[1] + '/both.pem'
    authorizer = users
    tls_control_required = tls_data_required = True
FTPServer(('127.0.0.1', 2121), Handler).serve_forever()
PY
for _ in $(seq 50); do (echo > /dev/tcp/127.0.0.1/2121) 2>/dev/null && break; sleep 0.2; done

echo '{"alt":1}' > "$work/ftp/a.geojson"
echo '{"bleibt":1}' > "$work/ftp/IST_RadlVorrangNetz_MunichWays_V20.geojson"
echo '{"neu":1}' > "$work/upload/a.geojson"
echo '{"b":1}' > "$work/upload/b.report.json"
export FTP_SERVER=ftp://localhost:2121 FTP_USERNAME=user FTP_PASSWORD=geheim-123
HOME="$work/home" ./ftp_upload.sh "$work/upload" . /save > "$work/upload.log" 2>&1 || fail "Upload"
cmp "$work/upload/a.geojson" "$work/ftp/a.geojson" || fail "Inhalt"
cmp "$work/upload/b.report.json" "$work/ftp/b.report.json" || fail "Inhalt b"
grep -q bleibt "$work/ftp/IST_RadlVorrangNetz_MunichWays_V20.geojson" || fail "fremde Datei verändert"
[[ "$(find "$work/ftp/save" -name 'a_20*.geojson' | wc -l)" == 1 ]] || fail "Kopie in save"
[[ -z "$(find "$work/ftp" -name '.in.*')" ]] || fail "temporäre Datei übrig"
grep -q 'STOR .*\.in\.a\.geojson' "$work/ftp.log" || fail "kein temporärer Name"
! grep -qE 'STOR ([^ ]*/)?a\.geojson' "$work/ftp.log" || fail "direkt auf den Zielnamen geschrieben"
! grep -q 'geheim' "$work/upload.log" || fail "Passwort im Log"
mkdir "$work/gpx"; echo '<gpx/>' > "$work/gpx/ostring.gpx"
for _ in 1 2; do HOME="$work/home" ./ftp_upload.sh "$work/gpx" strecken > "$work/upload.log" 2>&1 || fail "Unterordner"; done
cmp "$work/gpx/ostring.gpx" "$work/ftp/strecken/ostring.gpx" || fail "Datei im Unterordner"
echo "ok - Upload über temporären Namen, nichts gelöscht, Kopie in save"

# --- old copies --------------------------------------------------------------------------
python3 test/test_save_cleanup.py 2> "$work/unit.log" || fail "Regeln zum Aufräumen"
for time in 2020-02-03_10-00-00 2020-02-10_10-00-00; do echo alt > "$work/ftp/save/a_$time.geojson"; done
echo x > "$work/ftp/save/ohne Datum.txt"
mkdir -p "$work/ftp/save/ordner"
HOME="$work/home" python3 save_cleanup.py > "$work/save.log" || fail "Auflisten"
[[ -f "$work/ftp/save/a_2020-02-03_10-00-00.geojson" ]] || fail "ohne Haken gelöscht"
grep -q 'Überflüssig: 1 Dateien' "$work/save.log" || fail "Anzahl überflüssig"
HOME="$work/home" python3 save_cleanup.py --loeschen > "$work/save.log" || fail "Löschen"
[[ ! -f "$work/ftp/save/a_2020-02-03_10-00-00.geojson" ]] || fail "nicht gelöscht"
[[ -f "$work/ftp/save/a_2020-02-10_10-00-00.geojson" && -f "$work/ftp/save/ohne Datum.txt" && -d "$work/ftp/save/ordner" ]] || fail "zu viel gelöscht"
[[ "$(find "$work/ftp/save" -name 'a_20*.geojson' | wc -l)" == 2 && -f "$work/ftp/a.geojson" ]] || fail "zu viel gelöscht"
echo "ok - räumt nur überflüssige Kopien weg, und nur mit --loeschen"

! HOME="$work/home" FTP_PASSWORD=falsch-456 FTP_TIMEOUT=60 ./ftp_upload.sh "$work/upload" . > "$work/upload.log" 2>&1 || fail "falsches Passwort"
! grep -q 'falsch-456' "$work/upload.log" || fail "Passwort im Log"
! FTP_PASSWORD='' ./ftp_upload.sh "$work/upload" . > "$work/upload.log" 2>&1 || fail "fehlendes Passwort"
mkdir "$work/leer"
! ./ftp_upload.sh "$work/leer" . > "$work/upload.log" 2>&1 || fail "leerer Ordner"
! HOME="$work" ./ftp_upload.sh "$work/upload" . > "$work/upload.log" 2>&1 || fail "unbekanntes Zertifikat"
echo "ok - bricht ab bei falschem oder fehlendem Passwort, leerem Ordner und fremdem Zertifikat"

# --- public file -------------------------------------------------------------------------
python3 - "$work" > "$work/web.log" 2>&1 <<'PY' &
import http.server, sys
calls = []
class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        calls.append(1)
        good = self.path.startswith('/gut') or (self.path.startswith('/spaeter') and len(calls) > 1)
        body = open(sys.argv[1] + '/upload/a.geojson', 'rb').read() if good else b'<html>Wartung</html>'
        self.send_response(200); self.end_headers(); self.wfile.write(body)
http.server.HTTPServer(('127.0.0.1', 8099), Handler).serve_forever()
PY
for _ in $(seq 50); do (echo > /dev/tcp/127.0.0.1/8099) 2>/dev/null && break; sleep 0.2; done
VERIFY_WAITS="1 1" ./verify_public.sh http://localhost:8099/spaeter "$work/upload/a.geojson" > "$work/verify.log" || fail "zweiter Versuch"
grep -q Wartung "$work/verify.log" || fail "HTML-Antwort fehlt im Log"
VERIFY_WAITS="" ./verify_public.sh http://localhost:8099/gut "$work/upload/a.geojson" > "$work/verify.log" || fail "gleiche Datei"
! VERIFY_WAITS="1" ./verify_public.sh http://localhost:8099/html "$work/upload/a.geojson" > "$work/verify.log" || fail "HTML angenommen"
echo "ok - prüft die öffentliche Datei und fragt bei HTML noch einmal"

# --- release -----------------------------------------------------------------------------
mkdir -p "$work"/{bin,data,releases}
cat > "$work/bin/gh" <<'GH'
#!/usr/bin/env bash
# Keeps releases as folders: <tag>/notes. The newest one is the latest.
set -euo pipefail
cd "$RELEASES"
newest="$(ls -t | head -n 1)"
case "$2" in
  list) for tag in $(ls -t); do printf '{"tagName":"%s","isLatest":%s}\n' "$tag" "$([[ "$tag" == "$newest" ]] && echo true || echo false)"; done | jq -s . | jq -r "${@: -1}" ;;
  view) cat "$3/notes" ;;
  create) tag="$3"; mkdir "$tag"; shift 3
    while (($#)); do case "$1" in --latest) ;; --title) shift ;; --notes-file) cp "$2" "$tag/notes"; shift ;; *) cp "$1" "$tag/" ;; esac; shift; done ;;
esac
GH
chmod +x "$work/bin/gh"
export RELEASES="$work/releases" PATH="$work/bin:$PATH"
echo '{"a":1}' > "$work/data/MunichWays_V21.geojson"
echo '{"h":1}' > "$work/data/Hauptstrecken.geojson"
echo '{"createdAt":"2026-12-31T10:00:00Z","entries":5,"ways":9,"network":{"Hauptstrecke":1,"Bezirksstrecke":2},"problems":[]}' > "$work/data/MunichWays_V21.report.json"
today="v21-$(date -u +%F)"
./release.sh "$work/data" > "$work/release.log" || fail "erstes Release"
[[ "$(find "$work/releases/$today" -type f | wc -l)" == 6 ]] || fail "Dateien im Release"
grep -q '5 Einträge, 9 Wege' "$work/releases/$today/notes" || fail "Text im Release"
gzip -dc "$work/releases/$today/MunichWays_V21.geojson.gz" | cmp - "$work/data/MunichWays_V21.geojson" || fail "gzip"
./release.sh "$work/data" > "$work/release.log" || fail "gleicher Inhalt"
grep -q Unverändert "$work/release.log" || fail "gleicher Inhalt"
[[ "$(find "$work/releases" -mindepth 1 -maxdepth 1 | wc -l)" == 1 ]] || fail "überflüssiges Release"
sleep 1; echo '{"h":2}' > "$work/data/Hauptstrecken.geojson"
./release.sh "$work/data" > "$work/release.log" || fail "zweites Release"
[[ -d "$work/releases/$today-2" ]] || fail "zweites Release am selben Tag"
sleep 1; echo '<gpx/>' > "$work/data/ostring.gpx"
./release.sh "$work/data" > "$work/release.log" || fail "Release mit GPX"
[[ -f "$work/releases/$today-3/ostring.gpx" ]] || fail "GPX im Release"
grep -q 'ostring.gpx' "$work/releases/$today-3/notes" || fail "GPX in den Prüfsummen"
./release.sh "$work/data" > "$work/release.log" || fail "gleiche GPX-Dateien"
grep -q Unverändert "$work/release.log" || fail "gleiche GPX-Dateien"
echo "ok - Release nur bei neuem Inhalt, zweites am selben Tag mit -2"
