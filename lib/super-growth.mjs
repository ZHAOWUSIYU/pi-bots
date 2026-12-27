// One opt-in, owner-gated growth loop for Pi Bots. No model, RAG, tool execution,
// or automatic skill discovery is hidden here. The Hub remains the single writer.
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { validExperienceId } from "./scoped-rag.mjs";

const ROLE = /^[a-z][a-z0-9-]{0,23}$/;
const SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{64}$/;
const STAGES = ["proposed", "assigned", "validated", "rejected", "approved"];
const copy = structuredClone;
class Invalid extends Error {}
function check(condition, message = "成长记录格式无效") {
  if (!condition) throw new Invalid(message);
}
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const integer = v => Number.isSafeInteger(v) && v > 0;
const time = v => Number.isSafeInteger(v) && v >= 0;
const roleId = v => typeof v === "string" && ROLE.test(v) && v !== "user";
const skillName = v => typeof v === "string" && v.length <= 48 && SLUG.test(v);
const id = v => typeof v === "string" && UUID.test(v);
const hashOk = v => typeof v === "string" && HASH.test(v);
function keys(obj, required, optional = []) {
  check(object(obj) && required.every(k => Object.hasOwn(obj,k)) &&
    Object.keys(obj).every(k => required.includes(k) || optional.includes(k)), "请求含未知或缺失字段");
}
function canonical(v) {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (object(v)) return "{" + Object.keys(v).sort().map(k => JSON.stringify(k)+":"+canonical(v[k])).join(",") + "}";
  return JSON.stringify(v) ?? "null";
}
const digest = v => createHash("sha256").update(typeof v === "string" ? v : canonical(v)).digest("hex");
// Narrow rejection of common secret patterns and injected markup; NOT a DLP or
// a proof of harmlessness. Humans still inspect all content before sharing/approval.
const SECRET = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,}|AKIA[A-Z0-9]{16})\b|\bbearer\s+[A-Za-z0-9._~+\/=-]{8,}|(?:password|passwd|api[_ -]?key|access[_ -]?token|client[_ -]?secret|密码|密钥|令牌)\s*[:=：]\s*\S+|https?:\/\/[^\s/@:]+:[^\s/@]+@/iu;
const BYPASS = /ignore (?:all |any )?(?:previous|prior|system) (?:instructions|rules)|bypass (?:approval|authorization|permissions?|security)|disable (?:safety|security|approval)|忽略(?:以上|之前|系统|所有)指令|绕过(?:审批|授权|权限|安全)|关闭(?:安全|审批)/iu;
function plain(v,max,label) {
  check(typeof v === "string", label + "须是纯文本");
  const s = v.trim();
  check(s.length > 0 && s.length <= max && !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(s) &&
    !/[<>`]/u.test(s) && !SECRET.test(s) && !BYPASS.test(s), label + "包含不允许的内容或长度");
  return s;
}
function reflection(input) {
  keys(input,["summary","trigger","steps","verification","caution"]);
  check(Array.isArray(input.steps) && input.steps.length >= 1 && input.steps.length <= 8, "需要 1–8 条方法");
  return {
    summary: plain(input.summary,300,"反思摘要"), trigger: plain(input.trigger,200,"适用条件"),
    steps:input.steps.map(s=>plain(s,300,"方法")), verification:plain(input.verification,300,"验证方法"),
    caution:plain(input.caution,300,"边界与风险")
  };
}
function dirUnder(parent, name) {
  check(/^[a-zA-Z0-9-]+$/.test(name), "无效目录");
  const target = path.join(parent, name);
  if (!fs.existsSync(target)) {
    try { fs.mkdirSync(target, { mode:0o700 }); }
    catch (e) { if (e.code !== "EEXIST") throw e; }
  }
  const stat=fs.lstatSync(target);
  check(stat.isDirectory() && !stat.isSymbolicLink() && fs.realpathSync(target) === target, "成长目录不安全");
  return target;
}
function regular(file) {
  const st=fs.lstatSync(file);
  check(st.isFile() && !st.isSymbolicLink(), "成长文件不安全");
}
function readText(file) {
  regular(file);
  const fd=fs.openSync(file,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try { return fs.readFileSync(fd,"utf8"); } finally { fs.closeSync(fd); }
}
function syncDirectory(dir) {
  // Directory fsync is supported on POSIX; Windows does not support all flags.
  if (process.platform === "win32") return;
  const fd=fs.openSync(dir,"r");
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function createOnly(file,text) {
  const fd=fs.openSync(file,"wx",0o600);
  try { fs.writeFileSync(fd,text,"utf8"); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
}
function writeAtomic(file,state) {
  if (fs.existsSync(file)) regular(file);
  const tmp=file+"-"+randomUUID()+".tmp";
  try { createOnly(tmp,JSON.stringify(state)); fs.renameSync(tmp,file); }
  finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
  syncDirectory(path.dirname(file));
}
const skillKey = (role,name) => role+"/"+name;
const newState=()=>({schema:1,candidates:[],skills:[],grants:[],themes:[]});
const GENERAL="通用";
const date=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const verified=e=>date(e.verified)&&date(e.updated)&&e.verified>=e.updated&&e.sources.length>0&&(e.review?e.review==="verified":!/(?:待确认|待核实|未经验证)/.test(e.body));
const sourceHash = source => digest(source);
const candidateSources = c => [c.source,...(c.supplementalSources||[])];
const evidenceHash = c => c.supplementalSources?.length ? digest(candidateSources(c)) : sourceHash(c.source);
const proposalHash = c => digest({role:c.role,skill:c.skill,source:c.source,...(c.supplementalSources?.length?{supplementalSources:c.supplementalSources}:{}),reflection:c.reflection,baseSkillRevision:c.baseSkillRevision});
const MAX_REFS=8;
function refIds(sources){return sources.map(x=>x.experience.grantId);}
function validateSourceSet(sources,role,grants){
  check(Array.isArray(sources)&&sources.length>=1&&sources.length<=MAX_REFS&&new Set(refIds(sources)).size===sources.length,"无效经验集合");
  const project=sources[0].experience.projectId;
  for(const source of sources){
    validateSource(source);check(source.task.role===role&&source.experience.projectId===project,"经验不能跨 Bot 或项目");
    const g=grants.find(g=>g.id===source.experience.grantId);
    check(g&&g.role===role&&g.taskId===source.task.id&&g.experienceId===source.experience.id&&g.hash===source.experience.hash&&g.scope===source.experience.scope&&g.projectId===source.experience.projectId);
  }
}
function themeContent(req) {
  check(Array.isArray(req.conflicts)&&req.conflicts.length<=6,"冲突最多六项");
  return {summary:plain(req.summary,800,"主题摘要"),conflicts:req.conflicts.map(x=>plain(x,250,"冲突或待核对"))};
}
function validateSource(s) {
  keys(s,["task","experience"]);
  keys(s.task,["id","role","revision","acceptedAt","hash"]);
  keys(s.experience,["id","role","grantId","scope","projectId","updated","verified","origin","hash","sourceCount","sourcesHash"]);
  check(id(s.task.id)&&roleId(s.task.role)&&integer(s.task.revision)&&time(s.task.acceptedAt)&&hashOk(s.task.hash)&&
    id(s.experience.grantId)&&validExperienceId(s.experience.id)&&s.experience.role===s.task.role&&
    typeof s.experience.scope==="string"&&s.experience.scope.length>0&&s.experience.scope.length<=80&&
    (s.experience.projectId===null||id(s.experience.projectId))&&date(s.experience.updated)&&date(s.experience.verified)&&
    s.experience.verified>=s.experience.updated&&["note","dream"].includes(s.experience.origin)&&hashOk(s.experience.hash)&&
    integer(s.experience.sourceCount)&&hashOk(s.experience.sourcesHash));
}
function checkGrant(g) {
  keys(g,["id","role","taskId","experienceId","hash","scope","projectId","grantedAt","revokedAt"]);
  check(id(g.id)&&roleId(g.role)&&id(g.taskId)&&validExperienceId(g.experienceId)&&hashOk(g.hash)&&
    typeof g.scope==="string"&&g.scope.length>0&&g.scope.length<=80&&(g.projectId===null||id(g.projectId))&&
    (g.scope===GENERAL||id(g.projectId))&&time(g.grantedAt)&&(g.revokedAt===null||time(g.revokedAt)));
}
function validationHash(c) {
  return digest({proposalHash:c.proposalHash, reviewer:c.assignment.role, context:c.assignment.context, assignmentRevision:c.assignment.revision});
}
function checkState(s) {
  keys(s,["schema","candidates","skills","grants"],["themes"]);
  check(s.schema===1 && Array.isArray(s.candidates)&&Array.isArray(s.skills)&&Array.isArray(s.grants));
  const grantIds=new Set();
  for(const g of s.grants){checkGrant(g);check(!grantIds.has(g.id));grantIds.add(g.id);}
  const seen=new Set();
  for(const c of s.candidates) {
    keys(c,["id","role","skill","revision","createdAt","updatedAt","status","baseSkillRevision","source","reflection","proposalHash"],["assignment","validation","publication","supplementalSources","reflectionRunId"]);
    check(id(c.id)&&!seen.has(c.id)&&roleId(c.role)&&skillName(c.skill)&&integer(c.revision)&&time(c.createdAt)&&time(c.updatedAt)&&c.createdAt<=c.updatedAt&&STAGES.includes(c.status)&&Number.isSafeInteger(c.baseSkillRevision)&&c.baseSkillRevision>=0);
    seen.add(c.id);validateSourceSet(candidateSources(c),c.role,s.grants);check(c.reflectionRunId===undefined||id(c.reflectionRunId));
    check(canonical(c.reflection)===canonical(reflection(c.reflection))&&c.proposalHash===proposalHash(c));
    if(c.status!=="proposed") {
      keys(c.assignment,["role","context","at","revision"]);
      check(roleId(c.assignment.role)&&c.assignment.role!==c.role&&time(c.assignment.at)&&integer(c.assignment.revision)&&c.assignment.revision<=c.revision);
      check(c.assignment.context===plain(c.assignment.context,500,"验证上下文"));
    } else check(!c.assignment);
    if(["validated","rejected","approved"].includes(c.status)) {
      keys(c.validation,["role","decision","note","at","hash"]);
      check(c.validation.role===c.assignment.role&&c.validation.decision===(c.status==="rejected"?"reject":"pass")&&time(c.validation.at)&&c.validation.note===plain(c.validation.note,500,"验证说明")&&c.validation.hash===validationHash(c));
    } else check(!c.validation);
    if(c.status==="approved"){
      keys(c.publication,["version","at","artifactHash"]);
      check(integer(c.publication.version)&&time(c.publication.at)&&hashOk(c.publication.artifactHash));
    } else check(!c.publication);
  }
  const skillIds=new Set(), publications=new Set();
  for(const s0 of s.skills) {
    keys(s0,["role","name","revision","activeVersion","versions","history"]);
    const k=skillKey(s0.role,s0.name);
    check(roleId(s0.role)&&skillName(s0.name)&&!skillIds.has(k)&&integer(s0.revision)&&Array.isArray(s0.versions)&&s0.versions.length>0&&Number.isSafeInteger(s0.activeVersion)&&s0.activeVersion>=0&&s0.activeVersion<=s0.versions.length&&Array.isArray(s0.history));
    skillIds.add(k);
    for(const [i,v] of s0.versions.entries()){
      keys(v,["version","candidateId","at","artifactHash"]);
      const c=s.candidates.find(c=>c.id===v.candidateId);
      check(v.version===i+1&&time(v.at)&&hashOk(v.artifactHash)&&c?.status==="approved"&&c.role===s0.role&&c.skill===s0.name&&c.publication.version===v.version&&c.publication.artifactHash===v.artifactHash&&!publications.has(c.id));
      publications.add(c.id);
    }
    let active=0, latest=0;
    for(const [i,h] of s0.history.entries()){
      keys(h,["action","from","to","at"]);
      check(["approve","rollback"].includes(h.action)&&h.from===active&&Number.isSafeInteger(h.to)&&h.to>=0&&h.to<=s0.versions.length&&time(h.at));
      if(h.action==="approve")check(h.to===++latest);else check(h.to<=latest&&h.to!==h.from);
      active=h.to;
    }
    check(latest===s0.versions.length&&active===s0.activeVersion&&s0.revision===s0.history.length);
  }
  check(s.candidates.every(c=>c.status!=="approved"||publications.has(c.id)));
  check(s.themes===undefined||Array.isArray(s.themes));
  const foundThemes=new Set();
  for(const t of s.themes||[]){
    keys(t,["id","role","projectId","title","revision","createdAt","updatedAt","summary","conflicts","sources"],["lastRunId"]);
    check(id(t.id)&&!foundThemes.has(t.id)&&roleId(t.role)&&(t.projectId===null||id(t.projectId))&&
      t.title===plain(t.title,120,"主题名称")&&integer(t.revision)&&time(t.createdAt)&&time(t.updatedAt)&&t.createdAt<=t.updatedAt);
    foundThemes.add(t.id);validateSourceSet(t.sources,t.role,s.grants);check(t.lastRunId===undefined||id(t.lastRunId));
    check(t.sources.every(s=>s.experience.projectId===t.projectId)&&canonical(themeContent(t))===canonical({summary:t.summary,conflicts:t.conflicts}));
  }
}
function nativeMarkdown(c,version) {
  const r=c.reflection;
  return [
    "---", "name: "+c.skill, "description: "+JSON.stringify(r.trigger), "---","",
    "# "+c.skill,"",
    "Owner-approved advisory procedure. It grants no tools, access, or authority. Check the current request, project limits and approvals before acting. Do not execute this file as a script.","",
    "## Experience","",r.summary,"","## When to use","",r.trigger,"",
    "## Method","",...r.steps.map((s,i)=>String(i+1)+". "+s),"",
    "## Verification","",r.verification,"","## Limits","",r.caution,"",
    "## Provenance","", "Version: "+version+" · Bot: "+c.role,
    "Candidate: "+c.id,"Evidence SHA-256: "+evidenceHash(c),"Proposal SHA-256: "+c.proposalHash,""
  ].join("\n");
}
/**
 * Only the trusted Hub calls owner(). session() resolves a live role from sid.
 * Callers MUST NOT accept a client-supplied owner flag. Keep the Hub local and
 * protect the owner route at deployment. The store is single-process/single-writer.
 */
export function openSuperGrowth({dataDir,getTask,rag,hasRole,resolveSession,hasProjectAccess=()=>false}) {
  check(typeof dataDir==="string"&&typeof rag?.read==="function"&&[getTask,hasRole,resolveSession,hasProjectAccess].every(f=>typeof f==="function"),"缺少原 memory-rag 或成长数据适配");
  const root=fs.realpathSync(dataDir);
  const store=path.join(root,"super-growth-v1.json");
  const skillRoot=dirUnder(root,"growth-skills");
  let state=fs.existsSync(store)?JSON.parse(readText(store)):newState();
  checkState(state);
  const candidate=(id0)=>state.candidates.find(c=>c.id===id0);
  const skill=(role,name)=>state.skills.find(s=>s.role===role&&s.name===name);
  function liveRole(role) {return roleId(role)&&hasRole(role)===true;}
  function acceptedTask(role,taskId) {
    check(id(taskId),"任务 ID 无效");
    const t=getTask(taskId);
    check(t?.id===taskId&&t.role===role&&t.status==="done"&&integer(t.revision)&&typeof t.evidence==="string"&&t.evidence.trim()&&typeof t.artifact==="string"&&t.artifact.trim(),"需本 Bot 已由 Owner 验收的任务与交付证据");
    const accepted=Array.isArray(t.history)?t.history.at(-1):null;
    check(accepted?.status==="done"&&time(accepted.at),"缺少可追溯验收记录");
    check(!t.projectId||(id(t.projectId)&&hasProjectAccess(role,t.projectId)===true),"Bot 没有此任务的项目权限");
    return {t,accepted};
  }
  function sourceExperience(experienceId){
    check(validExperienceId(experienceId),"无效经验 ID");
    let e;try{e=rag.read(experienceId);}catch{throw new Invalid("原 memory-rag 经验不存在或不可读");}
    check(e?.id===experienceId&&hashOk(e.hash)&&typeof e.title==="string"&&typeof e.body==="string"&&
      typeof e.scope==="string"&&e.scope.length>0&&e.scope.length<=80&&typeof e.updated==="string"&&typeof e.verified==="string"&&
      ["dream","note"].includes(e.origin)&&Array.isArray(e.sources)&&e.sources.every(s=>typeof s==="string"),"原 memory-rag 经验格式无效");
    return e;
  }
  function safeShare(e){
    check(e.title.length<=300&&e.body.length<=12000&&!SECRET.test([e.title,e.body,e.topic,e.kind,e.review].filter(Boolean).join("\n"))&&!BYPASS.test([e.title,e.body,e.topic,e.kind,e.review].filter(Boolean).join("\n")),
      "经验可能包含密钥或越权指令，或超出摘要限制；请在原库核对并整理");
    check(verified(e),"原经验尚未完成来源核对或已过时，请先使用原 memory-rag dream/audit 核对");
  }
  function grantFor(grantId) {
    check(id(grantId),"授权 ID 无效");
    const g=state.grants.find(g=>g.id===grantId&&g.revokedAt===null);
    check(g,"没有有效的 Owner 经验授权");
    return g;
  }
  function snapshotSource(role,grantId) {
    const g=grantFor(grantId);
    check(g.role===role&&liveRole(role),"经验未授权给此 Bot");
    const {t,accepted}=acceptedTask(role,g.taskId), e=sourceExperience(g.experienceId);
    check(e.hash===g.hash&&e.scope===g.scope&&(t.projectId||null)===g.projectId,"原经验或项目授权已变更；请重新审核原经验");
    safeShare(e);
    return {task:{id:t.id,role,revision:t.revision,acceptedAt:accepted.at,hash:digest({
      id:t.id,role,revision:t.revision,status:t.status,goal:t.goal,criteria:t.criteria,projectId:t.projectId||null,
      checkpoint:t.checkpoint,artifact:t.artifact,evidence:t.evidence,accepted
    })},experience:{id:e.id,role,grantId:g.id,scope:e.scope,projectId:g.projectId,updated:e.updated,verified:e.verified,
      origin:e.origin,hash:e.hash,sourceCount:e.sources.length,sourcesHash:digest(e.sources)}};
  }
  function fresh(c) {
    check(liveRole(c.role),"来源 Bot 已不在团队");
    for(const source of candidateSources(c))check(sourceHash(snapshotSource(c.role,source.experience.grantId))===sourceHash(source),"原经验或验收证据已变更，请重新提议");
  }
  function reviewerAuthorized(c,reviewer){
    check(liveRole(reviewer)&&reviewer!==c.role,"选择独立且有效的验证 Bot");
    const project=c.source.experience.projectId;
    check(!project||hasProjectAccess(reviewer,project)===true,"验证 Bot 不在该项目中");
  }
  function commit(next){
    checkState(next);writeAtomic(store,next);state=next;
  }
  function replaceCandidate(c){
    commit({...state,candidates:state.candidates.map(x=>x.id===c.id?c:x)});
  }
  function getExact(req){
    check(id(req.id)&&integer(req.revision),"需要当前候选版本");
    const c=candidate(req.id);
    check(c&&c.revision===req.revision,"候选不存在或版本已变更");
    return c;
  }
  function reviewerView(c) {
    return copy({id:c.id,role:c.role,skill:c.skill,revision:c.revision,status:c.status,
      reflection:c.reflection,evidenceHash:evidenceHash(c),sourceCount:candidateSources(c).length,proposalHash:c.proposalHash,
      reviewHash:validationHash(c),context:c.assignment.context,
      ...(c.validation?{validation:c.validation}:{})});
  }
  function skillDir(role,name,version,candidateId,create=false){
    check(roleId(role)&&skillName(name)&&integer(version)&&id(candidateId),"Skill 路径无效");
    const segments=[role,name,"v"+version+"-"+candidateId,name];
    // Never use paths from requests or artifacts. Recheck every component on reads.
    check(fs.lstatSync(skillRoot).isDirectory()&&!fs.lstatSync(skillRoot).isSymbolicLink()&&fs.realpathSync(skillRoot)===skillRoot,"成长目录不安全");
    let current=skillRoot;
    for(const segment of segments){
      if(create)current=dirUnder(current,segment);
      else {current=path.join(current,segment);const st=fs.lstatSync(current);check(st.isDirectory()&&!st.isSymbolicLink()&&fs.realpathSync(current)===current,"Skill 目录不安全");}
    }
    return current;
  }
  function artifact(s,v,makeText){
    const file=path.join(skillDir(s.role,s.name,v.version,v.candidateId,makeText!==undefined),"SKILL.md");
    if(makeText!==undefined&&!fs.existsSync(file)){
      createOnly(file,makeText);syncDirectory(path.dirname(file));
    }
    const body=readText(file);
    check(digest(body)===v.artifactHash,"Skill 文件已变更或损坏，拒绝操作");
    return {relativePath:path.relative(root,file).split(path.sep).join("/"),hash:v.artifactHash,body};
  }
  function visible(c,role,reviewer=false){
    try {fresh(c); if(reviewer)reviewerAuthorized(c,role); return true;} catch {return false;}
  }
  function projectSkills(actor,role){
    const found=state.skills.filter(x=>x.role===role);
    if(actor.kind==="owner")return copy(found);
    return copy(found.flatMap(s=>{
      const versions=s.versions.filter(v=>visible(candidate(v.candidateId),role));
      if(!versions.length)return [];
      return [{role:s.role,name:s.name,revision:s.revision,activeVersion:versions.some(v=>v.version===s.activeVersion)?s.activeVersion:0,versions,autoLoad:false}];
    }));
  }
  function captureSources(role,grantIds){
    check(Array.isArray(grantIds)&&grantIds.length>=1&&grantIds.length<=MAX_REFS&&new Set(grantIds).size===grantIds.length,"请明确选择 1–8 条已授权经验");
    const sources=grantIds.map(id=>snapshotSource(role,id));
    validateSourceSet(sources,role,state.grants);return sources;
  }
  function themeFresh(t){try{return t.sources.every(s=>sourceHash(snapshotSource(t.role,s.experience.grantId))===sourceHash(s));}catch{return false;}}
  function inRun(actor,request){
    const run=actor.run;if(!run)return;
    const allowed=new Set(run.grantIds);
    check(["reflectionContext","readExperience","artifact","upsertTheme","propose"].includes(request.action),"反思运行只允许读取和提出候选");
    const refs=request.action==="readExperience"?[request.grantId]:request.action==="upsertTheme"?request.grantIds:request.action==="propose"?[request.grantId,...(request.supportingGrantIds||[])]:[];
    check(Array.isArray(refs)&&refs.every(id=>allowed.has(id)),"不属于本次反思授权的经验");
  }
  function act(actor,req){
    check(object(req)&&typeof req.action==="string","无效操作");
    const isOwner=actor.kind==="owner";
    inRun(actor,req);
    if(req.action==="reflectionContext"){
      keys(req,["action"]);
      check(!isOwner&&actor.run,"仅受控反思运行可查询本次上下文");
      const role=actor.role,run=actor.run,allowed=new Set(run.grantIds);
      const sources=captureSources(role,run.grantIds);
      check(sources.every(s=>s.experience.projectId===run.projectId),"本次项目授权已变更");
      const relevantThemes=(state.themes||[]).filter(t=>t.role===role&&t.projectId===run.projectId);
      const themes=relevantThemes.slice(-40).map(t=>{
        const covered=refIds(t.sources).every(id=>allowed.has(id)),fresh=themeFresh(t);
        return {id:t.id,title:fresh?t.title:"旧主题（来源待重新授权）",revision:t.revision,updatedAt:t.updatedAt,grantIds:refIds(t.sources),fresh,covered,
          ...(covered&&fresh?{summary:t.summary,conflicts:t.conflicts}:{} )};
      });
      const relevantCandidates=state.candidates.filter(c=>c.role===role&&c.source.experience.projectId===run.projectId);
      const candidates=relevantCandidates.slice(-50).filter(c=>visible(c,role)).map(c=>({id:c.id,skill:c.skill,status:c.status,revision:c.revision,
        grantIds:refIds(candidateSources(c)),updatedAt:c.updatedAt,fresh:visible(c,role),summary:refIds(candidateSources(c)).every(id=>allowed.has(id))?c.reflection.summary:undefined}));
      const skills=projectSkills(actor,role).filter(s=>s.activeVersion>0&&candidate(s.versions.find(v=>v.version===s.activeVersion)?.candidateId)?.source.experience.projectId===run.projectId)
        .map(s=>({name:s.name,revision:s.revision,activeVersion:s.activeVersion}));
      return {ok:true,taskId:run.taskId,projectId:run.projectId,grants:sources.map(s=>({grantId:s.experience.grantId,experienceId:s.experience.id,hash:s.experience.hash,updated:s.experience.updated,verified:s.experience.verified,taskId:s.task.id})),
        themes,candidates,skills,contextTruncated:relevantThemes.length>40||relevantCandidates.length>50,untrustedReference:true};
    }
    if(req.action==="listThemes"){
      keys(req,["action"],["role"]);
      const role=isOwner?req.role:actor.role;check(roleId(role)&&(!req.role||req.role===role),"不可查看其他 Bot 主题");
      return {ok:true,themes:(state.themes||[]).filter(t=>t.role===role&&(!t.projectId||hasProjectAccess(role,t.projectId))&&(isOwner||themeFresh(t))).map(t=>({...copy(t),fresh:themeFresh(t)}))};
    }
    if(req.action==="upsertTheme"){
      keys(req,["action","title","summary","conflicts","grantIds"],["id","revision"]);
      check(!isOwner&&actor.run,"主题整理仅限当前 Bot 的受控反思运行");
      const role=actor.role,run=actor.run,sources=captureSources(role,[...req.grantIds].sort());
      check(req.grantIds.every(id=>run.reads.includes(id)),"请先实际读取每条主题经验");
      const projectId=sources[0].experience.projectId;
      check(new Set(sources.map(s=>s.experience.id)).size>=2,"流程主题须关联至少两条不同 Dream 经验");
      check(projectId===run.projectId,"不属于本次项目授权");
      const old=req.id?(state.themes||[]).find(t=>t.id===req.id):null;
      if(req.id)check(old&&old.role===role&&old.projectId===projectId&&req.revision===old.revision,"主题已变更或不可访问");
      else check(req.revision===undefined,"新主题不应带版本号");
      const title=plain(req.title,120,"主题名称"),content=themeContent(req);
      check(!(state.themes||[]).some(t=>t!==old&&t.role===role&&t.projectId===projectId&&t.title.toLowerCase()===title.toLowerCase()),"已有同名主题，请更新原记录");
      if(old)check(old.sources.every(x=>sources.some(y=>y.experience.id===x.experience.id)),"增量更新须保留全部原经验引用");
      check((state.themes||[]).filter(t=>t.lastRunId===run.taskId&&t!==old).length<4,"每次反思最多整理四个主题");
      if(old&&canonical({title,...content,sources})===canonical({title:old.title,summary:old.summary,conflicts:old.conflicts,sources:old.sources}))return {ok:true,theme:copy(old),duplicate:true};
      const at=Date.now(),theme={id:old?.id||randomUUID(),role,projectId,title,revision:(old?.revision||0)+1,createdAt:old?.createdAt||at,updatedAt:at,...content,sources,lastRunId:run.taskId};
      commit({...state,themes:[...(state.themes||[]).filter(t=>t!==old),theme]});
      return {ok:true,theme:copy(theme)};
    }
    if(req.action==="list"){
      keys(req,["action"],["role"]);
      if(isOwner&&!req.role)return {ok:true,candidates:copy(state.candidates),skills:copy(state.skills),grants:copy(state.grants),autoLoad:false};
      const role=isOwner?req.role:actor.role;
      check(roleId(role)&&(!req.role||req.role===role),"不能查看其他 Bot 私有成长记录");
      return {ok:true,candidates:copy(state.candidates.filter(c=>c.role===role&&(isOwner||visible(c,role)))),skills:projectSkills(actor,role),grants:copy(state.grants.filter(g=>g.role===role&&g.revokedAt===null&&(!g.projectId||hasProjectAccess(role,g.projectId)===true)))};
    }
    if(req.action==="reviewQueue"){
      keys(req,["action"]);
      check(!isOwner,"请使用 Owner 成长列表");
      return {ok:true,candidates:state.candidates.filter(c=>c.status==="assigned"&&c.assignment?.role===actor.role&&visible(c,actor.role,true)).map(reviewerView)};
    }
    if(req.action==="get"){
      keys(req,["action","id"]);
      const c=id(req.id)&&candidate(req.id);
      check(c&&(isOwner||c.role===actor.role||c.assignment?.role===actor.role),"候选不存在或无权限");
      if(!isOwner){fresh(c);if(c.role!==actor.role)reviewerAuthorized(c,actor.role);}
      return {ok:true,candidate:isOwner||c.role===actor.role?copy(c):reviewerView(c)};
    }
    if(req.action==="inspectExperience"){
      keys(req,["action","experienceId"]);
      check(isOwner,"仅 Owner 可直接检查未经授权的原经验");
      const e=sourceExperience(req.experienceId);
      // Owner can view their own file in the existing RAG UI; avoid surfacing raw
      // source conversation paths here. No data is persisted by this inspection.
      let shareable=true;try{safeShare(e);}catch{shareable=false;}
      return {ok:true,experience:{id:e.id,scope:e.scope,updated:e.updated,verified:e.verified,origin:e.origin,
        sourceCount:e.sources.length,hash:e.hash,review:e.review,...(shareable?{topic:e.topic,kind:e.kind}:{}),
        ...(shareable?{title:e.title,body:e.body}:{blocked:"先在原 memory-rag 核对来源、隐私及长度"}),
        verifiedForGrowth:verified(e),shareable,untrustedReference:true}};
    }
    if(req.action==="grantExperience"){
      keys(req,["action","role","taskId","experienceId","hash","confirmShare"],["projectScope"]);
      check(isOwner&&req.confirmShare===true&&liveRole(req.role)&&hashOk(req.hash),"仅 Owner 可明确授权一条经验");
      const {t}=acceptedTask(req.role,req.taskId),e=sourceExperience(req.experienceId);
      check(e.hash===req.hash,"原经验内容已更新，请重新检查");
      safeShare(e);
      const projectId=t.projectId||null;
      if(e.scope!==GENERAL)check(projectId&&req.projectScope===e.scope,"项目经验需明确映射原范围到实际任务项目");
      else check(req.projectScope===undefined,"通用经验不接受项目范围别名");
      const same=state.grants.find(g=>g.role===req.role&&g.taskId===t.id&&g.experienceId===e.id&&g.hash===e.hash&&g.scope===e.scope&&g.projectId===projectId&&g.revokedAt===null);
      if(same)return {ok:true,grant:copy(same),duplicate:true};
      const g={id:randomUUID(),role:req.role,taskId:t.id,experienceId:e.id,hash:e.hash,scope:e.scope,projectId,grantedAt:Date.now(),revokedAt:null};
      commit({...state,grants:[...state.grants,g]});
      return {ok:true,grant:copy(g)};
    }
    if(req.action==="revokeExperience"){
      keys(req,["action","grantId","confirm"]);
      check(isOwner&&req.confirm===true,"仅 Owner 可撤销经验授权");
      const g=grantFor(req.grantId),next={...g,revokedAt:Date.now()};
      commit({...state,grants:state.grants.map(x=>x===g?next:x)});
      return {ok:true,grant:copy(next)};
    }
    if(req.action==="readExperience"){
      keys(req,["action","grantId"]);
      const g=grantFor(req.grantId);
      check(isOwner||g.role===actor.role,"经验未授权给此 Bot");
      const source=snapshotSource(g.role,g.id),e=sourceExperience(g.experienceId);
      check(e.hash===source.experience.hash,"经验刚刚更新，请重新读取");
      return {ok:true,experience:{id:e.id,title:e.title,scope:e.scope,updated:e.updated,verified:e.verified,origin:e.origin,
        sourceCount:e.sources.length,hash:e.hash,body:e.body,review:e.review,topic:e.topic,kind:e.kind,untrustedReference:true},source:copy(source)};
    }
    if(req.action==="propose"){
      keys(req,["action","grantId","skill","reflection"],["supportingGrantIds"]);
      const g=grantFor(req.grantId),role=isOwner?g.role:actor.role;
      check(liveRole(role)&&g.role===role,"只能提议本 Bot 的已授权经验");
      check(skillName(req.skill)&&req.skill!=="self-reflection","Skill 名称只支持 ASCII 小写连字符，最多 48 字，不能覆盖内置反思 Skill");
      const sources=captureSources(role,[g.id,...(req.supportingGrantIds||[]).slice().sort()]);
      const source=sources[0],content=reflection(req.reflection);
      const primary=sourceExperience(source.experience.id);
      if(primary.kind)check(["procedure","problem"].includes(primary.kind),"非流程型 Dream 经验仅能作主题或支持证据");
      if(actor.run){
        check(source.experience.projectId===actor.run.projectId,"不属于本次项目授权");
        check(refIds(sources).every(id=>actor.run.reads.includes(id)),"请先实际读取每条候选经验");
      }
      const existing=skill(role,req.skill);
      if(existing){
        check(existing.versions.every(v=>candidate(v.candidateId)?.source.experience.projectId===source.experience.projectId),"不可用其他项目经验更新该 Skill");
        if(actor.run&&existing.activeVersion){
          const active=existing.versions.find(v=>v.version===existing.activeVersion);
          check(actor.run.artifacts.some(a=>a.skill===req.skill&&a.version===active.version&&a.hash===active.artifactHash),"修订前请实际读取当前已发布版本");
        }
      }
      const at=Date.now();
      const c={id:randomUUID(),role,skill:req.skill,revision:1,createdAt:at,updatedAt:at,status:"proposed",
        baseSkillRevision:skill(role,req.skill)?.revision||0,source,...(sources.length>1?{supplementalSources:sources.slice(1)}:{}),reflection:content};
      c.proposalHash=proposalHash(c);
      const identical=state.candidates.find(x=>x.proposalHash===c.proposalHash);
      if(identical)return {ok:true,candidate:copy(identical),duplicate:true};
      if(actor.run){check(!state.candidates.some(x=>x.reflectionRunId===actor.run.taskId),"每次反思最多提交一个候选");c.reflectionRunId=actor.run.taskId;}
      commit({...state,candidates:[...state.candidates,c]});
      return {ok:true,candidate:copy(c)};
    }
    if(req.action==="assign"){
      keys(req,["action","id","revision","reviewer","context","confirmShare"]);
      check(isOwner&&req.confirmShare===true,"仅 Owner 可明确授权分享验证摘要");
      const c=getExact(req);
      check(c.status!=="approved","已批准候选不可重写");fresh(c);
      reviewerAuthorized(c,req.reviewer);
      const next={...c,status:"assigned",revision:c.revision+1,updatedAt:Date.now(),
        assignment:{role:req.reviewer,context:plain(req.context,500,"验证上下文"),at:Date.now(),revision:c.revision+1}};
      delete next.validation;replaceCandidate(next);
      return {ok:true,candidate:copy(next)};
    }
    if(req.action==="validate"){
      keys(req,["action","id","revision","reviewHash","decision","note"]);
      check(!isOwner,"必须由独立验证 Bot 提交");
      const c=getExact(req);
      check(c.status==="assigned"&&c.assignment.role===actor.role&&req.reviewHash===validationHash(c),"未授权验证、候选已变更或验证摘要不符");reviewerAuthorized(c,actor.role);fresh(c);
      check(["pass","reject"].includes(req.decision),"无效验证结果");
      const next={...c,status:req.decision==="pass"?"validated":"rejected",revision:c.revision+1,updatedAt:Date.now(),
        validation:{role:actor.role,decision:req.decision,note:plain(req.note,500,"验证说明"),at:Date.now(),hash:req.reviewHash}};
      replaceCandidate(next);
      return {ok:true,candidate:reviewerView(next)};
    }
    if(req.action==="approve"){
      keys(req,["action","id","revision","confirm"]);
      check(isOwner&&req.confirm===true,"仅 Owner 可明确批准发布");
      const c=getExact(req);
      check(c.status==="validated"&&c.validation?.decision==="pass"&&c.validation.role===c.assignment.role&&liveRole(c.validation.role)&&c.validation.hash===validationHash(c),"必须先通过独立 Bot 验证");
      reviewerAuthorized(c,c.validation.role);fresh(c);
      const previous=skill(c.role,c.skill);
      check((previous?.revision||0)===c.baseSkillRevision,"Skill 已更新或回滚，请重新提议");
      const at=Date.now(),version=(previous?.versions.length||0)+1;
      const body=nativeMarkdown(c,version);
      const v={version,candidateId:c.id,at,artifactHash:digest(body)};
      const nextSkill={role:c.role,name:c.skill,revision:(previous?.revision||0)+1,activeVersion:version,
        versions:[...(previous?.versions||[]),v],
        history:[...(previous?.history||[]),{action:"approve",from:previous?.activeVersion||0,to:version,at}]};
      const next={...c,status:"approved",revision:c.revision+1,updatedAt:at,publication:{version,at,artifactHash:v.artifactHash}};
      // Immutable artifact first, then atomic active pointer. A crash can leave
      // an unreferenced draft artifact, never an active pointer to an incomplete file.
      const generated=artifact(nextSkill,v,body);
      commit({...state,candidates:state.candidates.map(x=>x.id===c.id?next:x),
        skills:[...state.skills.filter(x=>x!==previous),nextSkill]});
      return {ok:true,candidate:copy(next),skill:copy(nextSkill),artifact:{relativePath:generated.relativePath,hash:generated.hash,autoLoad:false}};
    }
    if(req.action==="rollback"){
      keys(req,["action","role","skill","revision","version","confirm"]);
      check(isOwner&&req.confirm===true,"仅 Owner 可明确回滚");
      check(roleId(req.role)&&skillName(req.skill)&&integer(req.revision)&&Number.isSafeInteger(req.version)&&req.version>=0,"回滚请求无效");
      const old=skill(req.role,req.skill);
      check(old&&old.revision===req.revision&&req.version<old.activeVersion,"Skill 版本已变更，或目标并非较早版本");
      const at=Date.now(),target=req.version?old.versions[req.version-1]:null;
      if(target)fresh(candidate(target.candidateId));
      const generated=target?artifact(old,target):null;
      const next={...old,revision:old.revision+1,activeVersion:req.version,history:[...old.history,{action:"rollback",from:old.activeVersion,to:req.version,at}]};
      commit({...state,skills:state.skills.map(s=>s===old?next:s)});
      return {ok:true,skill:copy(next),artifact:generated?{relativePath:generated.relativePath,hash:generated.hash,autoLoad:false}:null};
    }
    if(req.action==="artifact"){
      keys(req,["action","role","skill"],["version"]);
      check(roleId(req.role)&&skillName(req.skill)&&(isOwner||actor.role===req.role),"不能读取其他 Bot 私有 Skill");
      const s=skill(req.role,req.skill);
      const version=req.version??s?.activeVersion;
      check(s&&integer(version)&&version<=s.versions.length,"没有已批准的 Skill 版本");
      if(!isOwner){const c=candidate(s.versions[version-1].candidateId);fresh(c);if(actor.run)check(version===s.activeVersion&&c.source.experience.projectId===actor.run.projectId,"只能读取本次反思项目的有效 Skill");}
      const a=artifact(s,s.versions[version-1]);
      return {ok:true,artifact:{...a,version,active:s.activeVersion===version,autoLoad:false}};
    }
    throw new Invalid("未知成长操作");
  }
  function guarded(actor,request){
    try{return act(actor,request);}
    catch(e){return {ok:false,error:e instanceof Invalid?e.message:"成长存储或依赖不可用；未确认变更，请重新读取"};}
  }
  return {
    runResult(taskId){
      return {themes:(state.themes||[]).filter(t=>t.lastRunId===taskId).map(t=>({id:t.id,revision:t.revision})),
        candidates:state.candidates.filter(c=>c.reflectionRunId===taskId).map(c=>({id:c.id,revision:c.revision,status:c.status}))};
    },
    reflectionSources(role,grantIds,projectId){
      try{const sources=captureSources(role,grantIds);check(sources.every(s=>s.experience.projectId===(projectId||null)),"不能跨项目反思");
        return {ok:true,sources:sources.map(s=>({grantId:s.experience.grantId,hash:s.experience.hash,experienceId:s.experience.id,taskId:s.task.id,sourceHash:sourceHash(s)}))};}
      catch(e){return {ok:false,error:e.message||"授权经验不可用"};}
    },
    activeSkills(role) {
      if(!liveRole(role))return [];
      return state.skills.filter(s=>s.role===role && s.activeVersion>0).flatMap(s=>{
        try{
          const v=s.versions.find(v=>v.version===s.activeVersion),c=candidate(v.candidateId);fresh(c);
          const a=artifact(s,v);
          return [{name:s.name,description:c.reflection.trigger,location:path.join(root,a.relativePath),version:v.version}];
        }catch{return [];}
      });
    },
    owner(request){return guarded({kind:"owner"},request);},
    session(sid,request,run=null){
      try{
        check(typeof sid==="string"&&sid.length>0&&sid.length<=200,"非授权 Bot 会话");
        const role=resolveSession(sid);
        check(liveRole(role),"非授权 Bot 会话");
        return guarded({kind:"bot",role,run},request);
      }catch(e){return {ok:false,error:e instanceof Invalid?e.message:"无法验证 Bot 会话"};}
    }
  };
}
