#!/bin/zsh
# 더블클릭하면 DAW Deck 서버가 켜집니다. 끄려면 이 창을 닫으세요.
cd "$(dirname "$0")"
[ -s "$HOME/.nvm/nvm.sh" ] && source "$HOME/.nvm/nvm.sh"
command -v node >/dev/null || { echo "Node.js가 없습니다. https://nodejs.org 에서 설치하세요."; read; exit 1; }
node server.js
