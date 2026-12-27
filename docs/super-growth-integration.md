# Super Bot 成长闭环（可接入 Pi Bots 的后端模块）

本模块只在原有 Pi Bots 内提供一个可追溯的成长纵切片，不是 Memory New RAG，也不是第二套经验库、向量检索或 Agent Runtime。

## 原 RAG 是经验真源

以现有私有仓库 ZHAOWUSIYU/memory-rag 的 system/memory.mjs 为准：经验是一条一个 Markdown，字段为 title / scope / updated / verified / origin / sources / body；梦境提炼及来源核对由原 system/dream.mjs 维护。其 scope=通用 或项目名，**不是 Bot 身份权限**。原 search、recall、sessionContext 不做 Bot ACL。故严禁把该全局库的召回/全部标题/原始会话直接附给多个不同角色并宣称隔离。

本模块：

- 调用实际安装的旧库 parseExperience，读取原 experience/<id>.md，完整 SHA-256；不会写入旧库、重制经验或嵌入数据。
- 仅接受原库已核对（verified 为不早于 updated 的有效日期且 sources 非空）经验；未知或无法核对的经验保持未接入状态。原 dream 的“已核对”不是正确性的绝对保证，仍需要独立验证 + Owner 批准。
- 不把通用自动等同于任何 Bot 可读；Owner 逐条审核 experienceId+原文件哈希，授权给**明确已验收任务+Bot**。如果原经验有项目名，必须显式确认该旧 scope 映射至现有 Task.projectId，且申请及审核 Bot 必须在此项目。
- Owner 授权前，Bot 无法枚举、读出旧库经验；撤销、来源内容变更、Task 变化、项目权限撤回会使候选和 Bot 可读取的历史 Skill 失效。原 RAG 既有独立功能未被修改。
- 原始会话、任务正文、交付文件路径、来源引用和经验正文不会复制进成长状态或 Skill 文档。保存的是来源 ID/版本/元数据/哈希、授权映射、Owner 明确分享的验证摘要、结构化反思和技能版本。
- 常见密钥、越权语言及可疑内容有保守拒绝，**不是完整 DLP/提示注入检测**；来源和反思均需人工审查。RAG 文本只作为 untrustedReference，不授予权限。

## 安装和单一 Hub 接入

复制 lib/scoped-rag.mjs 与 lib/super-growth.mjs 到 pi-bots/lib。保持现有 Pi Hub + Pi RPC/Bridge；无需模型、向量数据库、额外依赖或第二个服务。需要 Node 22+。已部署并授权的 memory-rag 根路径必须通过可信本机配置指定，由管理员控制，不能从 HTTP 请求中取路径。不存在或尚无真实经验时，UI 显示未配置/无授权，不伪造数据。

Hub 内（示例；按实际变量名接入）：

    import {openScopedRag} from "./lib/scoped-rag.mjs";
    import {openSuperGrowth} from "./lib/super-growth.mjs";
    const rag = await openScopedRag({memoryRoot: process.env.MEM_HOME});
    const growth = openSuperGrowth({
      dataDir: DATA,
      rag,
      getTask: id => tasks.find(t => t.id === id),
      hasRole: role => Boolean(readDef(DEFS,role) && !members[role]?.removed),
      resolveSession: sid => {
        const b=bots.get(sid);
        return b && Date.now()-b.lastSeen<30000 ? b.role : null;
      },
      hasProjectAccess: (role,projectId) => team.projects.some(p=>p.id===projectId&&p.roles.includes(role))
    });

任务由现有 task_progress 与 owner accept 路径产生，不能从模型请求提交任意 Task 或伪造验收。已有 task 仅在 status=done、最后 history=done、存在交付物/验证记录时可作为来源。稳定 role 是 Markdown basename，而不是显示名或 session id。原数据不复制。

Owner 路径调用 growth.owner(request)；Bot 路径调用 growth.session(服务端核实的实际 sessionId, request)，模块从现有活跃 session 查 role。两者**不得**依赖客户端传的 role/owner/approved 伪装身份，也不得将 owner() 直接暴露在 Bot tool 或普通可调用路由。现有 Hub 是可信单机/单 Owner 模式，拥有 bash/read 权限的本机进程并非沙箱隔离；有不可信 Bot 时必须增加独立的可信 Owner 审批通道和进程级隔离，不能单靠 localhost、SID 或此模块宣称强身份认证。模块本身不会自行指令派发，也不运行模型或工具。状态文件只允许单 Hub 写入。

## 最小 API 阶段

以下 request 字段均严格白名单。实际外部 transport 由 Hub 处理；所有动作均返回 ok 或错误，不回传底层文件系统路径与秘钥。

1. Owner: {action:"inspectExperience",experienceId:"docs-verify"}，返回当前文件哈希、来源核对状态及安全可分享正文；不安全/未核对只返回状态。
2. Owner: {action:"grantExperience",role:"neo",taskId:"<真实任务UUID>",experienceId:"docs-verify",hash:"<刚审核的64位SHA256>",confirmShare:true,projectScope:"旧经验的项目名"}。非通用经验必须 projectScope 并匹配任务现有项目。通用不接受 projectScope。
3. Bot: {action:"readExperience",grantId:"<授权UUID>"}，由目标角色 session 调用，只返回获授权源与 untrustedReference。Bot 可从原库共享经验提出反思；没有真实模型时不生成假经验。
4. Bot: {action:"propose",grantId:"<授权UUID>",skill:"verify-docs",reflection:{summary:"经验总结",trigger:"适用条件",steps:["方法"],verification:"如何验证",caution:"风险及权限边界"}}。候选 immutable proposalHash。
5. Owner: {action:"assign",id:"<候选UUID>",revision:1,reviewer:"echo",context:"经 Owner 审核可分享给审核角色的最小验证依据",confirmShare:true}。严格独立角色，项目成员条件。可重新指派，旧验证失效。
6. Reviewer: {action:"reviewQueue"} 或 {action:"get",id:"<候选UUID>"}，只得到授权反思、Owner 摘要、来源/提议哈希和 reviewHash，**不是原始会话**；借助已授权的现有任务/产物验证方法与事实。不能仅凭摘要宣称独立读过或复核原始证据。
7. Reviewer: {action:"validate",id:"<候选UUID>",revision:2,reviewHash:"<相应哈希>",decision:"pass",note:"实际验证依据与局限"}。拒绝 stale、同角色、非指定审核者；decision 可 reject。Owner 不替 reviewer 通过。
8. Owner: {action:"approve",id:"<候选UUID>",revision:3,confirm:true}。复核 source/task/project/原经验哈希及已实际提交的 independent validation 后明确发布。生成单独的版本化原生 Skill Markdown，不生成脚本，不改 Bot 配置或 RAG。
9. Owner: {action:"rollback",role:"neo",skill:"verify-docs",revision:<当前skill revision>,version:<更早版本或0>,confirm:true}。回滚指针不删除已批准历史文件；0 表示停用。回滚目标必须保持来源授权有效。
10. Owner: {action:"revokeExperience",grantId:"<授权UUID>",confirm:true}。不删除旧库、已批准历史和审计记录；Bot 读取、继续验证或批准该来源的内容会拒绝。已经发给独立审核人的信息无法撤回。

读接口 {action:"list",role?:...}（Owner 可看全部；Bot 只看自身有效授权记录）、{action:"get",id:...}、{action:"artifact",role:"neo",skill:"verify-docs",version?:N}（Owner 或本 Bot；Bot 仅在原来源仍有效时读取）。返回 autoLoad:false。发布与执行分离。

## 版本与失败边界

DATA/super-growth-v1.json：单写者校验 schema、原子替换、拒绝损坏格式、审批和回滚留有历史。每个候选的证据、来源 hash 与反思不更新；新增或重新审核使用新候选。并发审批同一 Skill 时旧 baseSkillRevision 拒绝。

DATA/growth-skills/<role>/<slug>/v<版本>-<候选UUID>/<slug>/SKILL.md：路径由服务端生成、检查符号链接与路径穿越、以独占创建写入，完整文件 hash。先写不可变 Skill，再原子切换状态的 activeVersion。崩溃可能遗留不被引用的文件，但不是已发布 Skill；不自动扫这个目录。禁止把 growth-skills 加到全局 skillDirs 或原 RAG 的自动 prompt。之后若 Owner 专门选择启用某已批准的 Skill，运行时须再次校验对应 source 和 artifact 的最新有效性，并仅给所属 Bot 当前任务选择性加载；现有工具授权不随 Skill 增加。没有实现自动 Skill 路由时真实显示未接入。

若发布中出现存储错误，重新读取状态确认，不盲目重试；本地原子替换不是断电或者任意外部动作 exactly-once 保证。模块不修改其他 Bot 的技能、已验收任务、原 Pi 会话或原 RAG 数据。

## 测试

    MEMORY_RAG_SYSTEM=/path/to/existing/memory-rag/system node --test test/super-growth.mjs

在独立验证目录用原 memory-rag 的 exact memory.mjs、lib.mjs、store.mjs 测试。原 parser source Git blob SHA 461f710b5934199ea32d4c25142088f6b85cb3b5。原仓仅下载程序而未读取用户实际记忆；测试仅合成文件/任务，并不表示真实模型 dream 或独立推理已验证。验证目录 validation-legacy 不是 Pi Bots 的运行依赖，不进入提交或发布。


Integrated Hub: POST /api/growth requires X-Pi-Bots-Owner-Token matching BOT_GROWTH_OWNER_TOKEN (>=32 characters; never inherited by Pi child). Without it owner routes are disabled. Local trusted-process limitation still applies. Valid approved own skill is offered only in role-specific catalog and loads at next turn only after explicit selection.
