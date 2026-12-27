#!/bin/bash
# YouTube Manager cho Mac - bấm đúp để chạy (lần đầu: chuột phải → Mở).
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
for d in "$HOME"/.nvm/versions/node/*/bin; do [ -x "$d/node" ] && PATH="$d:$PATH"; done
printf '\033]0;YouTube Manager\007'
if ! command -v node >/dev/null 2>&1; then
  echo "Khong tim thay Node.js. Cai Node 18 tro len (https://nodejs.org hoac: brew install node) roi chay lai."
  read -r -p "Bam Enter de dong..." _
  exit 1
fi
node server.js --open
read -r -p "Tool da dung. Bam Enter de dong..." _
