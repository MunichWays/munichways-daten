#!/usr/bin/env bash
# publish/ftp_upload.sh <local folder> <target path> [<path for dated copies>]
# Uploads every file of the folder. Each file is written under a temporary name and
# renamed when complete, so readers never get half a file. Nothing is ever deleted.
# Needs FTP_SERVER, FTP_USERNAME and FTP_PASSWORD.
set -euo pipefail

folder="${1:?local folder missing}"
target="${2:?target path missing}"
save="${3:-}"
for name in FTP_SERVER FTP_USERNAME FTP_PASSWORD; do
  if [[ -z "${!name:-}" ]]; then
    echo "::error::$name fehlt (Variablen und Secret der Organisation)."
    exit 1
  fi
done

commands="$(mktemp)"
trap 'rm -f "$commands"' EXIT
cat > "$commands" <<EOF
set cmd:fail-exit yes
set ftp:ssl-force yes
set ftp:ssl-protect-data yes
set ssl:verify-certificate yes
set ssl:check-hostname no
set net:timeout 60
set net:max-retries 3
set net:reconnect-interval-base 10
set xfer:use-temp-file yes
set xfer:temp-file-name .in.*
open --env-password -u "$FTP_USERNAME" "$FTP_SERVER"
EOF

time="$(date -u +'%Y-%m-%d_%H-%M-%S')"
if [[ -n "$save" ]]; then
  printf 'set cmd:fail-exit no\nmkdir -p "%s"\nset cmd:fail-exit yes\n' "$save" >> "$commands"
fi
if [[ "$target" != . ]]; then
  printf 'set cmd:fail-exit no\nmkdir -p "%s"\nset cmd:fail-exit yes\n' "$target" >> "$commands"
fi
count=0
for path in "$folder"/*; do
  [[ -f "$path" ]] || continue
  file="$(basename "$path")"
  {
    printf 'put "%s" -o "%s/%s"\nchmod 644 "%s/%s"\n' "$path" "$target" "$file" "$target" "$file"
    if [[ -n "$save" ]]; then
      printf 'put "%s" -o "%s/%s_%s.%s"\n' "$path" "$save" "${file%.*}" "$time" "${file##*.}"
    fi
  } >> "$commands"
  count=$((count + 1))
done
if [[ "$count" == 0 ]]; then
  echo "::error::Keine Dateien in $folder."
  exit 1
fi
echo bye >> "$commands"

# The password stays in the environment: not in the process list, not in the log.
LFTP_PASSWORD="$FTP_PASSWORD" timeout "${FTP_TIMEOUT:-900}" lftp -f "$commands"
echo "$count Dateien hochgeladen."
