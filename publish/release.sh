#!/usr/bin/env bash
# publish/release.sh <folder with MunichWays_V21.geojson, Hauptstrecken.geojson, the report and GPX files>
# Creates a GitHub release, but only if the content differs from the latest one.
# Needs GH_TOKEN and GH_REPO.
set -euo pipefail

folder="${1:?folder missing}"
files=(MunichWays_V21.geojson Hauptstrecken.geojson)
report="$folder/MunichWays_V21.report.json"
shopt -s nullglob
gpx=("$folder"/*.gpx)

notes="$(mktemp)"
trap 'rm -f "$notes"' EXIT
for file in "${files[@]}" "${gpx[@]##*/}"; do
  printf 'sha256 %s %s\n' "$(sha256sum "$folder/$file" | cut -d' ' -f1)" "$file" >> "$notes"
done

latest="$(gh release list --limit 100 --json tagName,isLatest --jq '.[] | select(.isLatest) | .tagName')"
if [[ -n "$latest" ]] && gh release view "$latest" --json body --jq .body | tr -d '\r' | grep '^sha256 ' | diff -q - "$notes" > /dev/null; then
  echo "Unverändert seit $latest, kein neues Release."
  exit 0
fi

{
  echo
  jq -r '"\(.entries) Einträge, \(.ways) Wege, davon auf Hauptstrecken \(.network.Hauptstrecke), im Bezirksnetz \(.network.Bezirksstrecke). Gebaut am \(.createdAt[0:10]). Hinweise zur Masterliste: \(.problems | length)."' "$report"
  echo
  echo "Felder: https://github.com/MunichWays/munichways-daten/blob/main/schema/MunichWays_V21.md"
} >> "$notes"

assets=("$report" "${gpx[@]}")
for file in "${files[@]}"; do
  gzip -9 -n -c "$folder/$file" > "$folder/$file.gz"
  assets+=("$folder/$file" "$folder/$file.gz")
done

day="v21-$(date -u +%F)"
tag="$day"
number=2
tags="$(gh release list --limit 100 --json tagName --jq '.[].tagName')"
while grep -qx "$tag" <<< "$tags"; do
  tag="$day-$number"
  number=$((number + 1))
done
gh release create "$tag" --latest --title "MunichWays $tag" --notes-file "$notes" "${assets[@]}"
echo "Release $tag angelegt."
