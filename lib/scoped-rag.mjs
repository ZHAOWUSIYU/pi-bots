// Read only the original ZHAOWUSIYU/memory-rag experience Markdown.
// Owner grants and candidate workflow are in super-growth.mjs. This adapter
// never starts dream, calls embeddings, invokes the global search or copies a store.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
const ID=/^[a-z0-9][a-z0-9-]{0,79}$/;
export const validExperienceId = v=>typeof v==="string"&&ID.test(v);
function verifyDir(p){
  const s=fs.lstatSync(p);
  if(!s.isDirectory()||s.isSymbolicLink()||fs.realpathSync(p)!==p)throw Error("memory-rag 目录不可用");
  return p;
}
function verifyFile(p){
  const s=fs.lstatSync(p);
  if(!s.isFile()||s.isSymbolicLink()||fs.realpathSync(p)!==p)throw Error("memory-rag 经验文件不可用");
  return s;
}
/** memoryRoot is a trusted deployment config, not an API argument. */
export async function openScopedRag({memoryRoot,parseExperience}){
  const root=fs.realpathSync(memoryRoot);
  const experienceDir=verifyDir(path.join(root,"experience"));
  if(!parseExperience){
    // Use the actual installed legacy parser, rather than approximating its schema.
    const source=path.join(verifyDir(path.join(root,"system")),"memory.mjs");
    verifyFile(source);
    ({parseExperience}=await import(pathToFileURL(source).href));
  }
  if(typeof parseExperience!=="function")throw Error("缺少原 memory-rag parseExperience 接口");
  return {
    read(experienceId){
      if(!validExperienceId(experienceId))throw Error("无效经验 ID");
      verifyDir(experienceDir);
      const file=path.join(experienceDir,experienceId+".md");
      if(verifyFile(file).size>1024*1024)throw Error("经验文件过大");
      const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
      let bytes;
      try{
        const st=fs.fstatSync(fd);
        if(!st.isFile()||st.size>1024*1024)throw Error("经验文件不可用");
        bytes=fs.readFileSync(fd);
        if(bytes.length>1024*1024)throw Error("经验文件过大");
      }finally{fs.closeSync(fd);}
      const raw=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
      const e=parseExperience(raw);
      if(!e||typeof e.title!=="string"||!e.title.trim()||typeof e.scope!=="string"||typeof e.updated!=="string"||
        typeof e.verified!=="string"||!["dream","note"].includes(e.origin)||!Array.isArray(e.sources)||
        e.sources.some(s=>typeof s!=="string")||typeof e.body!=="string"||!e.body.trim())throw Error("原始经验格式无效");
      // Enhanced Dream may record explicit review/topic/kind. Older trusted parser
      // ignores those fields: honor an explicit non-verified marker even then.
      const header=raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1]||"";
      function optionalField(name){
        const rows=[...header.matchAll(new RegExp("^"+name+":\\s*([^\\r\\n]+)$","gm"))].map(m=>m[1].trim().replace(/^["']|["']$/g,""));
        if(rows.length>1)throw Error("原经验元数据重复");
        const parsed=typeof e[name]==="string"&&e[name]?e[name]:undefined;
        if(rows[0]&&parsed&&rows[0]!==parsed)throw Error("原经验元数据不一致");
        return rows[0]||parsed;
      }
      const review=optionalField("review"),kind=optionalField("kind"),topic=optionalField("topic");
      if(review&&!["pending","verified","uncertain","partial","unverifiable"].includes(review))throw Error("无效原经验审核状态");
      if(kind&&!["problem","fact","decision","procedure","status"].includes(kind))throw Error("无效原经验类型");
      if(topic&&!/^[a-z0-9][a-z0-9-]{0,79}$/.test(topic))throw Error("无效原经验主题");
      return {id:experienceId,title:e.title,scope:e.scope,updated:e.updated,verified:e.verified,origin:e.origin,
        sources:e.sources,body:e.body,hash:createHash("sha256").update(bytes).digest("hex"),
        ...(review?{review}:{}),...(topic?{topic}:{}),...(kind?{kind}:{})};
    }
  };
}
