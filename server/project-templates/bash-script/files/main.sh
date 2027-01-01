#!/usr/bin/env bash
# Stop at the first error, and treat unset variables as mistakes.
set -euo pipefail

# Change this first: the folder to count. "." is the current folder.
folder="${1:-.}"

echo "Files in \"$folder\" by type:"
find "$folder" -type f -not -path '*/.*' |
  sed -e 's|.*/||' -e 's|^[^.]*$|(none)|' -e 's|.*\.|.|' |
  sort | uniq -c | sort -rn

echo
echo "Total size: $(du -sh "$folder" | cut -f1)"
