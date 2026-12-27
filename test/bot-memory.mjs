// Standalone integration check against disposable Hubs, never the user's profiles.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { memoryRequest } from '../lib/bot-memory.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-bot-profile-'));
const config = path.join(dir, 'config.json');
fs.writeFileSync(config, '{"modules":{}}');
let child, url;
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode) return;
  const done = once(child, 'exit'); child.kill('SIGKILL'); await done;
}
async function boot() {
  await stop();
  child = spawn(process.execPath, [fileURLToPath(new URL('../hub.mjs', import.meta.url))], {
    env: { ...process.env, BOT_HUB_DATA: dir, BOT_HUB_CONFIG: config, BOT_HUB_PORT: '0', BOT_HUB_DEFS: path.join(dir, 'bots') },
    stdio: ['ignore','pipe','inherit']
  });
  const [line] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(6000) });
  url = String(line).match(/http:\/\/127\.0\.0\.1:\d+\//)[0] + 'api/';
}
const api = async (route, data) => (await fetch(url + route, data && { method: 'POST', body: JSON.stringify(data) })).json();
const owner = (data, role = 'boss') => api('memory', { role, ...data });
const chat = text => api('send', { from: 'user', to: 'boss', personalChat: true, text });
const ctx = sid => api('bot/memory', { sid, action: 'context' });
try {
  await boot();
  await api('hello', { sid: 'one', role: 'boss' });
  await api('hello', { sid: 'two', role: 'dv-a' });
  assert.equal(memoryRequest('帮我解释“记住：习惯”'), null);
  assert.ok((await chat('记住：PRIVATE_PREF')).ok);
  assert.ok((await chat('记住：PRIVATE_PREF。')).ok);
  assert.ok((await chat('记住经验：PRIVATE_LESSON')).ok);
  assert.ok((await chat('你记得什么？')).open);
  assert.equal((await ctx('one')).notes.length, 2);
  assert.deepEqual((await ctx('two')).notes, []);
  assert.ok(!(await ctx('unknown')).ok);
  assert.ok(!(await api('bot/memory', { sid:'two', action:'add', kind:'name', text:'Bob' })).ok);
  assert.ok(!(await api('bot/memory', { sid:'two', action:'profile', kind:'name', text:'Bob', version:0, confirmAll:true })).ok);
  assert.ok(!(await owner({ action:'profile', kind:'name', text:'Bob', version:0 })).ok);
  const profile = { action:'profile', version:0, confirmAll:true };
  assert.ok(!(await owner({ ...profile, kind:'note', text:'SECRET' })).ok);
  assert.ok(!(await owner({ ...profile, kind:'timezone', text:'not-a-zone' })).ok);
  assert.ok((await owner({ ...profile, kind:'timezone', text:'Asia/Shanghai' })).ok);
  assert.ok((await owner({ ...profile, kind:'name', text:'小赵' })).ok);
  assert.deepEqual((await ctx('two')).profile, { 称呼:'小赵', 时区:'Asia/Shanghai' });
  assert.doesNotMatch(JSON.stringify(await api('state')), /PRIVATE_|小赵|Asia\/Shanghai/);
  await api('reset', {});
  await api('bot/update', { name:'boss', label:'新名字' });
  await boot();
  await api('hello', { sid:'new', role:'boss' });
  await api('hello', { sid:'peer', role:'dv-a' });
  const view = await ctx('new');
  assert.equal(view.notes.length, 2);
  assert.equal(view.profile.称呼, '小赵');
  assert.deepEqual((await ctx('peer')).notes, []);
  const { rows } = await owner({ action:'list' });
  const { id, version } = rows.find(r => r.kind === 'memory');
  assert.ok(!(await owner({ action:'forget', id, version }, 'dv-a')).ok);
  assert.ok((await owner({ action:'edit', id, version, text:'UPDATED' })).ok);
  assert.ok(!(await owner({ action:'forget', id, version })).ok);
  assert.match(JSON.stringify(await ctx('new')), /UPDATED/);
  assert.ok(!(await chat('忘记：UP')).ok);
  assert.ok((await chat('把记忆：UPDATED 改成 新偏好')).ok);
  assert.match(JSON.stringify(await ctx('new')), /新偏好/);
  assert.ok((await chat('忘记：新偏好')).ok);
  const zone = rows.find(r => r.kind === 'timezone');
  const drop = { action:'forget', id:zone.id, version:zone.version };
  assert.ok(!(await owner(drop)).ok);
  assert.ok((await owner({ ...drop, confirmAll:true })).ok);
  assert.deepEqual((await ctx('peer')).profile, { 称呼:'小赵' });
  assert.doesNotMatch(JSON.stringify(await ctx('new')), /UPDATED|PRIVATE_PREF/);
  await api('hello', { sid:'peer', role:'boss' });
  assert.ok(!(await api('bot/memory', { sid:'peer', role:'dv-a', action:'add', kind:'lesson', text:'stale' })).ok);
  await api('bye', { sid:'new' });
  assert.ok(!(await ctx('new')).ok);
  console.log('ok: local chat, role isolation, restart, profile consent, stale writes and forgetting');
} finally {
  await stop(); fs.rmSync(dir, { recursive:true, force:true, maxRetries:5 });
}
