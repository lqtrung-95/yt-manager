#!/bin/bash
# Soát video trước khi upload (bản Mac). Bấm đúp, rồi kéo thả video (và thumbnail nếu có) vào cửa sổ này, Enter.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
for d in "$HOME"/.nvm/versions/node/*/bin; do [ -x "$d/node" ] && PATH="$d:$PATH"; done
printf '\033]0;QC-VIDEO\007'
if [ $# -eq 0 ]; then
  echo "Keo tha file video (va thumbnail neu co) vao cua so nay roi bam Enter:"
  read -r line
  eval "set -- $line"
fi
node qc.js "$@"
echo
read -r -p "Bam Enter de dong..." _
