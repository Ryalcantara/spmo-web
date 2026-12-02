#!/bin/sh
# Make the SPMO code people scan to get in.
#   ./make-qr.sh https://<where-the-site-is>/ <read-only Turso token>
# Writes private/spmo-code.png and private/spmo-code.html (open it and print). Anyone holding the code can READ
# the registry; to cut everyone off, revoke the token and print a new code.
set -eu
[ $# -eq 2 ] || { echo "usage: $0 <site url> <read-only token>" >&2; exit 2; }
# the token travels on paper: never let a writable one through
case "$(printf '%s' "$2" | cut -d. -f2 | tr '_-' '/+' | base64 -d 2>/dev/null || true)" in
  *'"a":"ro"'*) ;;
  *) echo "That token isn't read-only. Make one with: turso db tokens create spmo --read-only" >&2; exit 1 ;;
esac
url="${1%/}/#c=$2"
cd "$(dirname "$0")" && mkdir -p private
qrencode -l M -s 12 -m 2 -o private/spmo-code.png "$url"
cat > private/spmo-code.html <<EOF
<!doctype html><meta charset="utf-8"><title>SPMO code</title>
<style>body{font:18px system-ui,sans-serif;text-align:center;padding:40px;color:#1c2422}img{width:9cm;image-rendering:pixelated}h1{margin:0 0 6px}p{color:#56625f}</style>
<h1>SPMO Registry</h1><p>Point your phone camera here, then add it to your Home Screen.</p>
<img src="spmo-code.png" alt="SPMO code"><p>Works without internet after the first open.</p>
EOF
echo "private/spmo-code.html is ready to print."
