#!/usr/bin/env bash
# publish/verify_public.sh <url> <local file>
# Compares the public file with the local one. The webspace sometimes answers with an
# HTML page and HTTP 200, so it is asked again after a while. VERIFY_WAITS="" asks once.
set -euo pipefail

url="${1:?url missing}"
expected="$(sha256sum "${2:?local file missing}" | cut -d' ' -f1)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

for wait in 0 ${VERIFY_WAITS-60 300 900}; do
  sleep "$wait"
  # The query avoids old answers from a cache in between.
  if curl --silent --show-error --fail --location --max-time 300 --dump-header "$work/header" \
      --output "$work/body" "$url?sha=${expected:0:12}"; then
    if [[ "$(sha256sum "$work/body" | cut -d' ' -f1)" == "$expected" ]]; then
      echo "Öffentlich und richtig: $url"
      exit 0
    fi
    echo "Falscher Inhalt unter $url:"
    cat "$work/header"
    head -c 300 "$work/body"
    echo
  fi
done
echo "Nicht öffentlich oder falsch: $url"
exit 1
