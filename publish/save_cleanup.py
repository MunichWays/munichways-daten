"""Tidies the dated copies on the webspace (folder /save of the FTP account).

  python publish/save_cleanup.py            only lists, changes nothing
  python publish/save_cleanup.py --loeschen deletes the copies listed as superfluous

Kept are all copies of the last KEEP_DAYS days, the last copy of each of the last KEEP_MONTHS
months, the last copy of every year and the newest copy of each file. Only names like <file>_2027-01-01_12-30-00.geojson count as copies,
everything else stays. Needs lftp, FTP_SERVER, FTP_USERNAME and FTP_PASSWORD.
"""
import datetime
import os
import re
import subprocess
import sys
import tempfile

KEEP_DAYS = 28
KEEP_MONTHS = 6
COPY = re.compile(r'^(?P<file>[\w.-]+?)_(?P<time>\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d)\.(?P<end>geojson|json)$')
SETTINGS = '''set cmd:fail-exit yes
set ftp:ssl-force yes
set ftp:ssl-protect-data yes
set ssl:verify-certificate yes
set ssl:check-hostname no
set net:timeout 60
set net:max-retries 3
set net:reconnect-interval-base 10
'''


def parse(listing):
    """Lines '<bytes> <name>' of lftp's cls."""
    files = {}
    for line in listing.splitlines():
        match = re.match(r'^\s*(\d+)\s+(.+?)\s*$', line)
        if match and not match[2].endswith('/'):
            files[match[2]] = int(match[1])
    return files


def superfluous(names, today):
    """Names of the copies that may go."""
    copies = {}
    for name in names:
        match = COPY.match(name)
        if not match:
            continue
        try:
            time = datetime.datetime.strptime(match['time'], '%Y-%m-%d_%H-%M-%S')
        except ValueError:
            continue
        copies.setdefault((match['file'], match['end']), []).append((time, name))
    result = []
    for group in copies.values():
        group.sort()
        age = {name: (today.year - time.year) * 12 + today.month - time.month for time, name in group}
        last_of_month = {(time.year, time.month): name for time, name in group if age[name] <= KEEP_MONTHS}
        last_of_year = {time.year: name for time, name in group}
        keep = {*last_of_month.values(), *last_of_year.values(), group[-1][1]}
        result += [name for time, name in group if name not in keep and (today - time.date()).days > KEEP_DAYS]
    return sorted(result)


def lftp(commands):
    missing = [n for n in ('FTP_SERVER', 'FTP_USERNAME', 'FTP_PASSWORD') if not os.environ.get(n)]
    if missing:
        sys.exit(f'::error::{", ".join(missing)} fehlt (Variablen und Secret der Organisation).')
    with tempfile.NamedTemporaryFile('w', suffix='.lftp', delete=False) as script:
        script.write(SETTINGS + 'open --env-password -u "{FTP_USERNAME}" "{FTP_SERVER}"\n'.format(**os.environ) + commands + '\nbye\n')
    try:
        # The password stays in the environment: not in the process list, not in the log.
        return subprocess.run(['lftp', '-f', script.name], env={**os.environ, 'LFTP_PASSWORD': os.environ['FTP_PASSWORD']},
                              check=True, stdout=subprocess.PIPE, text=True, timeout=900).stdout
    finally:
        os.unlink(script.name)


def listing():
    return parse(lftp('cls -1sB --block-size=1 /save'))


def mb(size):
    return f'{size / 1e6:,.0f} MB'


def main():
    delete = '--loeschen' in sys.argv[1:]
    files = listing()
    old = superfluous(files, datetime.datetime.now(datetime.timezone.utc).date())
    groups = {}
    for name, size in files.items():
        match = COPY.match(name)
        group = groups.setdefault(match['file'] if match else '(keine datierte Kopie, bleibt)', [0, 0, 0, 0])
        group[0] += 1
        group[1] += size
        if name in old:
            group[2] += 1
            group[3] += size
    print(f'/save: {len(files)} Dateien, {mb(sum(files.values()))}')
    for name, (count, size, gone, freed) in sorted(groups.items(), key=lambda item: -item[1][1]):
        print(f'  {name}: {count} Dateien, {mb(size)}, überflüssig {gone}, {mb(freed)}')
    print(f'Überflüssig: {len(old)} Dateien, {mb(sum(files[name] for name in old))}')
    for name in old:
        print('  ', name)
    print('Ohne Datum im Namen:', ', '.join(name for name in files if not COPY.match(name)) or '-')
    if not delete:
        print('Nur aufgelistet, nichts gelöscht.')
        return
    if old:
        lftp('\n'.join(f'rm "/save/{name}"' for name in old))
    left = listing()
    wrong = [name for name in old if name in left] + [name for name in files if name not in old and name not in left]
    if wrong:
        sys.exit(f'::error::Stand nach dem Löschen unerwartet: {wrong[:10]}')
    print(f'Gelöscht: {len(old)} Dateien. /save: {len(left)} Dateien, {mb(sum(left.values()))}')


if __name__ == '__main__':
    main()
