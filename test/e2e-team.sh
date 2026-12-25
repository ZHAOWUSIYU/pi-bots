#!/bin/bash
# End-to-end in a real interactive pi (Windows pi in a WSL tmux with its own socket; own hub port and folders,
# nothing of your real Pi Bots is touched):
#   /bot on opens the supervisor and DV-A as background sessions; the page adds a bot; it gets its prompt, tools
#   and skills; an edit takes effect on its next turn; remove closes it; the supervisor proposes a bot and you
#   approve it in the inbox; /bot off and /bot on again bring the members back in their old sessions.
#   MSYS_NO_PATHCONV=1 wsl.exe -e bash /mnt/c/Users/ZZHAO3/bot-hub/test/e2e-team.sh
set -u
ROOT=C:/Users/ZZHAO3/bot-hub/test/e2e-team
W=/mnt/c/Users/ZZHAO3/bot-hub/test/e2e-team
TM="tmux -L pibots-e2e"
PORT=8817; H=http://127.0.0.1:$PORT
rm -rf $W; mkdir -p $W/work $W/main $W/sidebar
export BOT_HUB_PORT=$PORT BOT_HUB_DATA=$ROOT/data BOT_HUB_DEFS=$ROOT/bots BOT_HUB_WORK=$ROOT/work BOT_HUB_NO_BROWSER=1
export PI_SIDEBAR_DIR=$ROOT/sidebar PI_SIDEBAR_ONLY=e2e-team
export WSLENV="BOT_HUB_PORT:BOT_HUB_DATA:BOT_HUB_DEFS:BOT_HUB_WORK:BOT_HUB_NO_BROWSER:PI_SIDEBAR_DIR:PI_SIDEBAR_ONLY"
echo '{"show":true,"titleModel":"off"}' > $W/sidebar/config.json
wait_for() { for i in $(seq 1 "${2:-60}"); do $TM capture-pane -t a -p | grep -q -F "$1" && return 0; sleep 1; done; echo "!! 等不到：$1"; return 1; }
# Windows curl and node: WSL's own curl cannot reach the hub on Windows' 127.0.0.1
st() { curl.exe -s $H/api/state | node.exe -e "let _r='';process.stdin.on('data',d=>_r+=d).on('end',()=>{const j=JSON.parse(_r);$1})"; }
# JSON through a file, so Chinese text is sent as UTF-8
api() { printf '%s' "$2" > $W/req.json; curl.exe -s -XPOST "$H$1" -H "content-type: application/json; charset=utf-8" --data-binary "@$(wslpath -w $W/req.json)"; echo; }
waitfor_say() { # role, how many 'say' items must exist
	for i in $(seq 1 90); do r=$(st "const s=j.feed.filter(f=>f.kind==='say'&&f.from==='$1');console.log(s.length>=$2?s[s.length-1].text.replace(/\s+/g,' ').slice(0,240):'')"); [ -n "$r" ] && { echo "$1 says: $r"; return; }; sleep 2; done; echo "!! $1 did not answer"; }
alive_n() { for i in $(seq 1 60); do n=$(st "console.log(j.bots.filter(b=>b.alive).length)" 2>/dev/null); [ "$n" = "$1" ] && return 0; sleep 1; done; return 1; }

$TM kill-session -t a 2>/dev/null
cd $W/main
$TM new-session -d -s a -x 150 -y 42 "cmd.exe /c pi --no-mcp -nc; sleep 3"
wait_for "alt+s 选会话" 60; sleep 2

echo "===== 1 /bot on"
$TM send-keys -t a "/bot on" Enter
alive_n 2
st "console.log('host',j.host);for(const b of j.bots)console.log(' ',b.role,b.label,'alive='+b.alive,'cwd='+b.cwd)"

echo "===== 2 the page adds dv-b (tools: read; skills: code-rules)"
api /api/bot/create '{"name":"dv-b","label":"DV-B","note":"e2e","prompt":"You are bot {label}. Answer in English in one line: TOOLS: <your tool names, comma separated> SKILLS: <the names in your available_skills list, comma separated, or none>","tools":["read"],"skills":["code-rules"]}'
alive_n 3; echo "alive: $(st "console.log(j.bots.filter(b=>b.alive).map(b=>b.role).join(' '))")"

echo "===== 3 ask dv-b (real model turn)"
api /api/send '{"from":"user","to":"dv-b","text":"List your tools and skills."}' >/dev/null
waitfor_say dv-b 1

echo "===== 4 edit dv-b on the page: add bash; its next turn"
api /api/bot/update '{"name":"dv-b","tools":["read","bash"]}'
sleep 2
api /api/send '{"from":"user","to":"dv-b","text":"List your tools and skills now."}' >/dev/null
waitfor_say dv-b 2

echo "===== 5 sidebar"
$TM capture-pane -t a -p | head -14 | cut -c1-40

echo "===== 6 remove dv-b"
api /api/bot/remove '{"name":"dv-b"}'
sleep 5
st "for(const b of j.bots)console.log(' ',b.role,'alive='+b.alive,'removed='+b.removed)"

echo "===== 7 the supervisor proposes a bot (real model turn); you approve in the inbox"
api /api/send '{"from":"user","to":"boss","text":"测试：请用 create_bot 申请一个名叫 wave 的 bot（显示名 波形），只给 read 工具、不给 skills，提示词写一句它负责看波形。申请后等我批，批了就用 tell_user 告诉我结果，别的什么都不做。"}' >/dev/null
id=""
for i in $(seq 1 90); do id=$(st "const t=j.todos.find(t=>!t.done&&t.kind==='添加 bot');console.log(t?t.id:'')"); [ -n "$id" ] && break; sleep 2; done
st "const t=j.todos.find(t=>t.id==='$id');console.log('inbox:',t&&t.kind,'|',t&&t.title)"
api /api/answer "{\"id\":\"$id\",\"choice\":0}"
alive_n 3; echo "alive: $(st "console.log(j.bots.filter(b=>b.alive).map(b=>b.role).join(' '))")"
r3=""
for i in $(seq 1 60); do r3=$(st "const s=j.feed.filter(f=>f.kind==='msg'&&f.from==='boss'&&f.to==='user');console.log(s.length?s[s.length-1].text.replace(/\s+/g,' ').slice(0,200):'')"); [ -n "$r3" ] && break; sleep 2; done
echo "boss tells you: $r3"
head -7 $W/bots/wave.md 2>/dev/null

echo "===== 8 /bot off"
before=$(st "console.log(j.bots.filter(b=>b.sessionFile).map(b=>b.role+'='+b.sessionFile.slice(-12)).join(' '))")
$TM send-keys -t a "/bot off" Enter; sleep 5
$TM capture-pane -t a -p | grep -F "Pi Bots 已关闭" | tail -1 | sed 's/^.*Pi Bots/Pi Bots/' | cut -c1-80
echo "alive after off: $(st "console.log(j.bots.filter(b=>b.alive).length)")"

echo "===== 9 /bot on again: the members that are not removed come back in their old sessions"
$TM send-keys -t a "/bot on" Enter
alive_n 3
after=$(st "console.log(j.bots.filter(b=>b.sessionFile).map(b=>b.role+'='+b.sessionFile.slice(-12)).join(' '))")
echo "before: $before"; echo "after:  $after"
echo "alive: $(st "console.log(j.bots.filter(b=>b.alive).map(b=>b.role).join(' '))")"
$TM capture-pane -t a -p | head -12 | cut -c1-40

$TM send-keys -t a "/bot off" Enter; sleep 4
$TM send-keys -t a C-d; sleep 3
$TM kill-session -t a 2>/dev/null
P=$(cmd.exe /c "netstat -ano" 2>/dev/null | grep "127.0.0.1:$PORT .*LISTENING" | awk '{print $5}' | tr -d '\r' | head -1)
[ -n "$P" ] && cmd.exe /c "taskkill /PID $P /F" >/dev/null 2>&1
echo done
# the test's sessions are not yours: take them out of ~/.pi/agent/sessions so your sidebar does not list them
rm -rf /mnt/c/Users/ZZHAO3/.pi/agent/sessions/--C--Users-ZZHAO3-bot-hub-test-e2e-team-* $W
