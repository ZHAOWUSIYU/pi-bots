// Bounded owner-visible recent event projection. Pi remains the original transcript source.
import fs from "node:fs";
import path from "node:path";
import { NAME_RE } from "./def.mjs";

const validRole = v => typeof v === "string" && NAME_RE.test(v) && v !== "user";
export const rolesOf = item => [...new Set([item.from, item.to, item.by, ...(Array.isArray(item.tags) ? item.tags : [])].filter(validRole))];
export const chatFor = (item, role) => !item.taskId && (
  item.kind === "say" && item.from === role ||
  item.kind === "msg" && (item.from === "user" && item.to === role || item.from === role && item.to === "user"));
export function openTimeline(dir, legacy = []) {
  const file = path.join(dir, "bot-timeline-v1.jsonl");
  const items = new Map(), byRole = new Map(), preview = new Map();
  let max = 0, writes = 0, diskHealthy=true;
  const ROLE_LIMIT = 500, GLOBAL_LIMIT = 3000;
  function register(item) {
    if (!Number.isSafeInteger(item?.seq) || item.seq < 1) return;
    const copy = structuredClone(item);
    items.set(item.seq, copy); max = Math.max(max, item.seq);
    for (const role of rolesOf(copy)) {
      if (!byRole.has(role)) byRole.set(role, new Set());
      byRole.get(role).add(copy.seq);
      if (chatFor(copy, role) && (preview.get(role)?.seq || 0) <= copy.seq) preview.set(role, copy);
    }
  }
  if (fs.existsSync(file)) try {
    const lines = fs.readFileSync(file, "utf8").split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      try { register(JSON.parse(lines[i])); }
      catch (error) {
        // A crash may leave only the final record incomplete. Don't silently lose earlier rows.
        if (i !== lines.length - 1) throw error;
        fs.writeFileSync(file, lines.slice(0, i).join("\n") + "\n", { mode: 0o600 });
      }
    }
  } catch(e){diskHealthy=false;console.error("Timeline read degraded:",e.message);}
  function compact() {
    // Keep recent events for each Bot, then globally cap the retained projection.
    const wanted = new Set();
    for (const [role, ids] of byRole) {
      const kept = [...ids].sort((a,b)=>b-a).slice(0, ROLE_LIMIT);
      byRole.set(role, new Set(kept));
      for (const id of kept) wanted.add(id);
    }
    const keep = [...wanted].sort((a,b)=>b-a).slice(0, GLOBAL_LIMIT);
    const retained = new Set(keep);
    for (const [role, ids] of byRole) {
      for (const id of ids) if (!retained.has(id)) ids.delete(id);
      if (!ids.size) byRole.delete(role);
    }
    for (const id of items.keys()) if (!retained.has(id)) items.delete(id);
    for (const [role, item] of preview) if (!retained.has(item.seq)) preview.delete(role);
    const tmp = file + ".tmp";
    if(diskHealthy)try{
      fs.writeFileSync(tmp, keep.reverse().map(id=>JSON.stringify(items.get(id))).join("\n") + "\n", { mode:0o600 });
      fs.renameSync(tmp,file);
    }catch(e){diskHealthy=false;console.error("Timeline compact degraded:",e.message);}
    writes = 0;
  }
  function append(item) {
    if (!Number.isSafeInteger(item?.seq) || !rolesOf(item).length) return;
    const projected = {...item, ...(typeof item.text==="string" && item.text.length > 12000 ? {text:item.text.slice(0,12000)+"…",truncated:true} : {})};
    if(diskHealthy)try{fs.appendFileSync(file, JSON.stringify(projected) + "\n", { mode: 0o600 });}
    catch(e){diskHealthy=false;console.error("Timeline write degraded:",e.message);}
    register(projected);
    if (++writes >= 500) compact();
  }
  // Keep every still-retained message on upgrade; older Pi history is not reconstructed.
  for (const item of legacy) if (!items.has(item.seq) && (item.seq > max || !diskHealthy)) append(item);
  if (items.size) compact();
  return {
    append,
    has: id => items.has(id),
    maxSeq: () => max,
    last: role => preview.get(role) || null,
    page(role, { before = Infinity, limit = 60, mode = "chat" } = {}) {
      if (!validRole(role)) throw new Error("Invalid Bot ID");
      limit = Number.isFinite(limit) ? Math.max(1, Math.min(100, Math.floor(limit))) : 60;
      const ids = [...(byRole.get(role) || [])].filter(n => n < before).sort((a,b) => b-a);
      const rows = [];
      for (const id of ids) {
        const item = items.get(id);
        if (mode === "chat" && !chatFor(item, role)) continue;
        rows.push(item);
        if (rows.length > limit) break;
      }
      const more = rows.length > limit;
      if (more) rows.pop();
      return { items: rows.reverse(), nextBefore: more ? rows[0].seq : null, more };
    },
    clear() {
      if(diskHealthy)try{fs.writeFileSync(file, "", { mode: 0o600 });}catch(e){diskHealthy=false;console.error("Timeline reset degraded:",e.message);}
      items.clear(); byRole.clear(); preview.clear();
    }
  };
}
