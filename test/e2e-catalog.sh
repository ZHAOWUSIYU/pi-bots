#!/bin/bash
# Does the page see every tool of the pi window, MCP ones included? A real pi (with MCP) in its own tmux, hub and folders.
#   MSYS_NO_PATHCONV=1 wsl.exe -e bash /mnt/c/Users/ZZHAO3/bot-hub/test/e2e-catalog.sh
set -u
ROOT=C:/Users/ZZHAO3/bot-hub/test/e2e-cat
W=/mnt/c/Users/ZZHAO3/bot-hub/test/e2e-cat
TM="tmux -L pibots-cat"
PORT=8819; H=http://127.0.0.1:$PORT
rm -rf $W; mkdir -p $W/main $W/sidebar
export BOT_HUB_PORT=$PORT BOT_HUB_DATA=$ROOT/data BOT_HUB_DEFS=$ROOT/bots BOT_HUB_WORK=$ROOT/work BOT_HUB_NO_BROWSER=1
export PI_SIDEBAR_DIR=$ROOT/sidebar PI_SIDEBAR_ONLY=e2e-cat
export WSLENV="BOT_HUB_PORT:BOT_HUB_DATA:BOT_HUB_DEFS:BOT_HUB_WORK:BOT_HUB_NO_BROWSER:PI_SIDEBAR_DIR:PI_SIDEBAR_ONLY"
echo '{"show":true,"titleModel":"off"}' > $W/sidebar/config.json
cat_tools() { curl.exe -s $H/api/catalog | node.exe -e "let r='';process.stdin.on('data',d=>r+=d).on('end',()=>{const j=JSON.parse(r);const m=j.tools.filter(t=>t.name.startsWith('mcp__'));console.log(j.tools.length+' tools, '+m.length+' MCP: '+[...new Set(m.map(t=>t.name.split('__')[1]))].join(', '))})"; }
$TM kill-session -t a 2>/dev/null
cd $W/main
$TM new-session -d -s a -x 150 -y 42 "cmd.exe /c pi -nc; sleep 3"
for i in $(seq 1 60); do $TM capture-pane -t a -p | grep -q -F "alt+s 选会话" && break; sleep 1; done; sleep 2
$TM send-keys -t a "/bot on" Enter
sleep 6; echo "right after /bot on: $(cat_tools)"
sleep 40; echo "40 s later:         $(cat_tools)"
echo "each bot's own tools:"
curl.exe -s $H/api/state | node.exe -e "let r='';process.stdin.on('data',d=>r+=d).on('end',()=>{const j=JSON.parse(r);for(const b of j.bots)console.log('  '+b.role+': '+(b.activeTools?b.activeTools.map(t=>t.name).join(', '):'(none reported)'))})"
node.exe C:/Users/ZZHAO3/bot-hub/test/shot-tools.cjs $PORT
$TM send-keys -t a "/bot off" Enter; sleep 4
$TM send-keys -t a C-d; sleep 3
$TM kill-session -t a 2>/dev/null
P=$(cmd.exe /c "netstat -ano" 2>/dev/null | grep "127.0.0.1:$PORT .*LISTENING" | awk '{print $5}' | tr -d '\r' | head -1)
[ -n "$P" ] && cmd.exe /c "taskkill /PID $P /F" >/dev/null 2>&1
rm -rf /mnt/c/Users/ZZHAO3/.pi/agent/sessions/--C--Users-ZZHAO3-bot-hub-test-e2e-cat-* $W
echo done
