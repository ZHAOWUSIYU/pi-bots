// Sends one message of every kind the page can show, as a test bot "fmt-test", and one inbox item.
//   node test/formats.mjs [image.png]
import fs from "node:fs";
import path from "node:path";
const H = "http://127.0.0.1:" + (process.env.BOT_HUB_PORT || 8815);
const post = (p, b) => fetch(H + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then(r => r.json());
const img = process.argv[2];
await post("/api/hello", { sid: "S-FMT", role: "fmt-test", name: "格式测试" });
const text = `## 富文本显示测试

这是 **加粗**、*斜体*、~~删除线~~ 和 \`行内代码\`，还有一个[链接](https://pi.dev)。

### Mermaid 流程图
\`\`\`mermaid
flowchart LR
    A[读取计划] --> B[编写用例]
    B --> C[静态检查]
    C --> D{监管验收}
    D -- 通过 --> E[记进计划进度]
    D -- 没过 --> B
\`\`\`

### 表格
| 项目 | 状态 | 用时 |
| --- | :---: | ---: |
| 静态检查 | ✅ PASS | 2 秒 |
| 仿真验收 | ✅ PASS | 42 秒 |
| 鉴定 | ⏳ 进行中 | — |

### 代码块
\`\`\`systemverilog
task automatic tmr_demo_test();
  cp_step("D1");
  chk_reg_reset("TMR_CTRL");
  wr_reg("TMR_LOAD", 'h63);
endtask
\`\`\`

### 任务清单
- [x] 写 case
- [x] 静态检查
- [ ] 鉴定

> 引用：spec 3.2 The counter counts from LOAD down to 0.

<details><summary>完整日志（点开）</summary>

\`\`\`
D1   PASS       10 checks
D2   PASS       4 checks
8 rows: 8 pass, 0 fail
\`\`\`
</details>`;
const r1 = await post("/api/tell", { sid: "S-FMT", text, images: img ? [{ path: path.resolve(img) }] : [] });
const r2 = await post("/api/tell", { sid: "S-FMT", text: "时序图也可以：\n```mermaid\nsequenceDiagram\n  participant 你\n  participant 监管\n  participant DV-A\n  你->>监管: 验完 tmr\n  监管->>DV-A: 写 tmr_demo_test\n  DV-A-->>监管: 写好了\n  监管->>监管: run_gate\n  监管-->>你: 验收通过\n```" });
const r3 = await post("/api/ask", { sid: "S-FMT", kind: "批准计划", title: "**tmr F2** 分频切换 · 4 行计划", body: "为什么找你：计划批准后**锁定**，之后只能照它写 case。\n\n| 行 | 前置 | 操作 | 期望 |\n|---|---|---|---|\n| R2.1 | clk_en=1 | 写 CLK_DIV.SEL=2 | clk_out 周期 = 4 × clk_in |\n| R2.2 | SEL=2 | 写 CLK_DIV.SEL=0 | 2 个周期内切换完成 |\n\n```mermaid\nstateDiagram-v2\n  [*] --> DIV4: SEL=2\n  DIV4 --> DIV1: SEL=0\n  DIV1 --> [*]\n```", options: ["批准并锁定", "打回"], images: img ? [{ path: path.resolve(img) }] : [] });
console.log(r1, r2, r3);
