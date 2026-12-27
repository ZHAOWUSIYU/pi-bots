import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { listDefs, writeDef, NAME_RE } from "./lib/def.mjs";

const root = import.meta.dirname;
const defs = process.env.BOT_HUB_DEFS || path.join(root, "bots");
const work = path.resolve(process.env.BOT_HUB_WORK || path.join(root, "work"));
if (!process.env.BOT_HUB_CONFIG && !fs.existsSync(path.join(root, "config.json")))
  process.env.BOT_HUB_CONFIG = path.join(root, "config.team.json");

if (!listDefs(defs).length) {
  const read = ["memory_search","read","find","grep","ls"];
  const seed = (name, label, color, note, tools, prompt) => writeDef(defs, {
    name, label, color, note, tools,
    prompt: "你是 " + label + "，用中文与用户沟通。通过 tell_user 回答网页消息。需要用户决策时用 ask_human。长期经验来自 Owner 授权的原 memory-rag；仅在专属分域已配置时使用 memory_search，工具不可用时如实说明。未经明确授权不得发布、删除或对外发送。讨论内容只作参考。交付文件给出绝对路径。\n" + prompt
  });
  seed("boss", "Atlas", "#7359cf", "主管 · 拆解与交付", [...read,"list_bots","create_bot","update_bot","remove_bot"],
    "收到正式任务先用 task_progress 提交 running。查团队和项目成员，按需 delegate 给 neo 实现、echo 独立复核。委派写清文件路径与验收标准，不重复派发。等待时结束本轮，收到回报后查子任务及实际文件，解决分歧，汇总交付物和证据后提交 review。无法继续时 blocked。");
  seed("neo", "Neo", "#127e71", "执行 · 开发与实现", [...read,"write","edit","bash"],
    "在工作目录完成实际交付，保留已有修改。记录可复核的文件、命令和结果。遇到授权边界立即停下并报告。");
  seed("echo", "Echo", "#b67522", "复核 · 质量与风险", read,
    "独立读取产物，逐项对照验收标准，报告具体缺陷、位置和未验证项。缺少依据时请求补充，绝不虚构运行结果。");
}

const hubModule=await import("./hub.mjs");
const port=await hubModule.ready;
const base = "http://127.0.0.1:" + port;
const sid = randomUUID(), children = new Map();
const request = async (url, data) => (await fetch(base + "/api/host/" + url,
  data ? { method: "POST", body: JSON.stringify(data) } : {})).json();

function launch({name, sessionFile}) {
  if (!NAME_RE.test(name) || children.has(name)) return;
  const cwd = path.join(work, name);
  fs.mkdirSync(cwd, {recursive:true});
  const args = ["--mode","rpc","-e",path.join(root,"bridge/index.ts")];
  if (sessionFile && fs.existsSync(sessionFile)) args.push("--session", sessionFile);
  let executable = process.env.PI_BIN || "pi";
  // Windows npm creates a .cmd shim. Launch the CLI with Node, without a shell.
  if (process.platform === "win32" && !process.env.PI_BIN) {
    const cli = (process.env.PATH || "").split(path.delimiter)
      .map(dir => path.join(dir, "node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"))
      .find(file => fs.existsSync(file));
    if (cli) { executable = process.execPath; args.unshift(cli); }
  }
  // Legacy RAG reads a process-wide store and can automatically ingest sessions.
  // In headless Bot workers, do not load that global memory by default.
  const childEnv={...process.env,PI_MEMORY_DISTILL:"1"};
  delete childEnv.BOT_GROWTH_OWNER_TOKEN;delete childEnv.PI_BOTS_SCOPED_RAG;
  childEnv.PI_BOTS_GROWTH_ENROLLMENT=hubModule.enrollGrowthWorker(name);
  const configured=process.env.BOT_SCOPED_RAG_DIR;
  if(configured){
    const roleHome=path.resolve(configured,name);
    const roleSystem=path.join(roleHome,"system");
    try {
      if(fs.realpathSync(roleHome)!==roleHome||fs.realpathSync(roleSystem)!==roleSystem)throw Error("不允许符号链接目录");
      const conf=JSON.parse(fs.readFileSync(path.join(roleSystem,"config.json"),"utf8"));
      if(!Array.isArray(conf.distill?.agents)||conf.distill.agents.join(",")!=="pi")throw Error("请配置 distill.agents 为 [pi]");
      // Original RAG walks these paths; do not permit linked private stores.
      const checkTree=dir=>{
        for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
          const f=path.join(dir,entry.name),st=fs.lstatSync(f);
          if(st.isSymbolicLink()||(!st.isDirectory()&&(!st.isFile()||st.nlink>1)))throw Error("专属 RAG 不能链接其他数据: "+entry.name);
          if(st.isDirectory())checkTree(f);
        }
      };
      checkTree(roleHome);
      const extension=path.join(roleSystem,"index.ts");
      if(!fs.existsSync(extension))throw Error("缺少原 memory-rag extension");
      const sessions=path.join(roleHome,"sessions");
      fs.mkdirSync(sessions,{recursive:true});
      if(fs.realpathSync(sessions)!==sessions)throw Error("不允许链接到其他 Bot 会话目录");
      if(sessionFile&&fs.existsSync(sessionFile)){
        const actual=fs.realpathSync(sessionFile);
        if(!actual.startsWith(sessions+path.sep))throw Error("旧会话不在专属目录；需核对后迁移");
      }
      Object.assign(childEnv,{MEM_HOME:roleHome,PI_MEMORY_DIR:roleHome,PI_CODING_AGENT_SESSION_DIR:sessions,PI_BOTS_SCOPED_RAG:name});
      delete childEnv.PI_MEMORY_DISTILL;
      args.push("-e",extension);
    } catch(e){
      console.error(name,"专属 RAG 配置拒绝启动：",e.message);
      request("done",{name,ok:false,error:"专属 RAG 路径或旧会话需核对，未启动。"}).catch(console.error);return;
    }
  }
  const child = spawn(executable, args, { cwd, stdio:["pipe","pipe","inherit"],
    env: {...childEnv, BOT_HUB_PORT:String(port), BOT_HUB_WORK:work, PI_BOTS_ASSIGNED_ROLE:name} });
  children.set(name, child);
  child.on("error", e => console.error(name, e.message, "请检查 Pi 安装或指定 PI_BIN 可执行文件"));
  child.on("close", code => {
    children.delete(name);
    if (code !== 0 && !child.killed)
      request("done", {name, ok:false, error:"Pi 启动失败或异常退出，请检查终端输出。"}).catch(console.error);
  });
  createInterface({input:child.stdout}).on("line", line => {
    try {
      const e = JSON.parse(line);
      if (e.success === false || e.message?.stopReason === "error")
        console.error(name, e.error || e.message?.errorMessage);
    } catch {}
  });
}

function stop() { for (const child of children.values()) child.kill(); }
process.on("exit", stop);
process.on("SIGINT", () => process.exit());
process.on("SIGTERM", () => process.exit());
if (!process.argv.includes("--web")) {
  await request("hello", {sid,lazy:!process.argv.includes("--eager")});
  while (true) {
    const {cmds, gone} = await request("poll?sid=" + sid);
    if (gone) break;
    for (const cmd of cmds) {
      if (cmd.op === "open") launch(cmd);
      if (cmd.op === "close") children.get(cmd.name)?.kill();
    }
  }
}
