// 基础工具：时间、ID、分词、相似度、JSONL 读写。仅用 Node 标准库。
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, existsSync, writeFileSync, renameSync, unlinkSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const round3 = (v) => Math.round(v * 1000) / 1000;

export function toDate(x) {
  if (x instanceof Date) return x;
  if (typeof x === 'number') return new Date(x);
  return new Date(x); // ISO 字符串
}
export function iso(x) { return toDate(x).toISOString(); }
export function daysBetween(a, b) { return (toDate(b) - toDate(a)) / 86400000; }
export function yyyymm(x) { const d = toDate(x); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
export function yyyymmdd(x) { const d = toDate(x); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; }
export function localDayKey(x) { const d = toDate(x); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

export function shortHash(text) { return createHash('sha256').update(String(text)).digest('hex').slice(0, 12); }

// 分词：拉丁词/数字串 + 中文 bigram（外加单字，保短串可匹配）
export function tokenize(text) {
  const t = String(text || '').toLowerCase();
  const tokens = new Set();
  for (const m of t.matchAll(/[a-z0-9][a-z0-9._-]*/g)) tokens.add(m[0]);
  const cjkRuns = t.match(/[\u4e00-\u9fff\u3400-\u4dbf]+/g) || [];
  for (const run of cjkRuns) {
    if (run.length === 1) { tokens.add(run); continue; }
    for (let i = 0; i < run.length - 1; i++) tokens.add(run.slice(i, i + 2));
    tokens.add(run); // 整串也作为一个 token，长实体（人名/项目名）可整串命中
  }
  return tokens;
}

// 分词备忘（P3 #13 / A22）：内容寻址——同一文本在进程内只分词一次。门控上下文
// 与检索每轮都要对全史逐条分词，而语料只增不回改文本（事件落盘不可变；事实的
// subject/predicate/object/summary 在其生命周期内不变，关旧立新走新行），按文本
// 本身做键天然不会过期。返回值与 tokenize 逐字等价；现有消费方（jaccard /
// coverage / scoreCandidate）对结果集均只读，共享同一 Set 安全。容量封顶防
// 长跑进程内存无界：超限整表清空（只是备忘，清空无副作用、随后自然重建）。
const _tokenizeMemo = new Map();
const TOKENIZE_MEMO_CAP = 50000;
export function tokenizeMemo(text) {
  const key = String(text || '');
  const hit = _tokenizeMemo.get(key);
  if (hit) return hit;
  const toks = tokenize(key);
  if (_tokenizeMemo.size >= TOKENIZE_MEMO_CAP) _tokenizeMemo.clear();
  _tokenizeMemo.set(key, toks);
  return toks;
}

export function jaccard(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let inter = 0;
  for (const x of setA) if (setB.has(x)) inter++;
  return inter / (setA.size + setB.size - inter);
}

export function readJsonl(file) {
  if (!existsSync(file)) return [];
  const out = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try { out.push(JSON.parse(s)); } catch { /* 跳过损坏行，不让一条坏数据拖垮全库 */ }
  }
  return out;
}

// ---------- 原子落盘 + 坏档隔离（批2 / 审计 A2） ----------
// 状态类文件统一走 writeFileAtomic：先写同目录临时文件、再 rename 覆盖——同卷
// rename 是原子替换，写一半断电/崩溃时目标文件只会是旧版或新版完整内容，绝不
// 出现半截档。临时名带 pid+时刻+自增序：多进程同写一个目标时各写各的临时文件、
// rename 互不撕裂（最后一个 rename 获胜，内容始终完整）。
let atomicTmpSeq = 0;
export function writeFileAtomic(file, data, opts) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${(atomicTmpSeq += 1)}`;
  try {
    writeFileSync(tmp, data, opts);
    renameSync(tmp, file);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* 临时文件未建成或已改名，忽略 */ }
    throw e;
  }
}

// 坏档隔离：状态文件解析失败时，把原文件改名备份为 <原名>.corrupt-<时间戳> 再按
// 默认值起步——绝不静默蒸发（审计 A2 的核心后果：约定防重账 firedPros 就曾只存
// 在单文件里，静默重置会致重复叫醒）。返回备份路径，改名失败返回 null；
// 告警由调用方按各自通道补（core 走审计流水，插件走 warn 日志）。
export function quarantineCorruptFile(file) {
  const bak = `${file}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  try { renameSync(file, bak); return bak; } catch { return null; }
}

// ---------- 跨进程文件锁（批4 / 审计 A1） ----------
// 三个常驻进程（DSH 插件宿主、独立面板、mcp-server）+ CLI 各持一份 MemoryCore 写
// 同一 dataDir。收口办法不是单写者转发（进程生命周期彼此独立、面板须在宿主挂掉
// 时可用、core API 全同步无法低成本异步化），而是给 dataDir 加一把粗粒度跨进程
// 锁：所有「读-改-写」临界区在锁内以盘面为准重读、改、写回，序号在锁内分配。
// 实现：锁 = 一个目录，mkdirSync 的原子性即抢占语义（NTFS/POSIX 同成立），零第
// 三方依赖。owner.json 记 {pid, at, token}：
// - 残锁回收双判据：所有者 pid 已不存在，或锁龄 > staleMs（临界区均为毫秒级文件
//   操作，30 秒必为异常）——回收走 rename-aside（原子，只有一个回收者成功）+ 删除。
// - 同进程可重入：模块级计数表（core 全同步、临界区内无 await，重入安全），复合
//   操作（applyPreview 等）可套外层锁，内层原语锁自动变 no-op，无死锁面（只有一把锁）。
// - 释放时校验 token：本进程的锁若因超龄被他人回收，绝不误拆新所有者的锁。
const LOCK_DEFAULT_TIMEOUT_MS = 20000;
const LOCK_DEFAULT_STALE_MS = 30000;
const heldFileLocks = new Map(); // resolve(lockDir) -> { count, token }

export function sleepMsSync(ms) {
  if (ms <= 0) return;
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch { // SharedArrayBuffer 不可用时退化为忙等（仅毫秒级）
    const end = Date.now() + ms;
    while (Date.now() < end) { /* spin */ }
  }
}

function lockOwner(lockDir) {
  try {
    const o = JSON.parse(readFileSync(`${lockDir}/owner.json`, 'utf8'));
    if (o && typeof o.pid === 'number') return o;
  } catch { /* owner 未写完或已损坏：按目录 mtime 判龄 */ }
  try { return { pid: null, at: statSync(lockDir).mtimeMs }; } catch { return null; }
}

function pidAlive(pid) {
  if (!pid || pid === process.pid) return true;
  try { process.kill(pid, 0); return true; } catch (e) { return !!(e && e.code === 'EPERM'); }
}

function stealStaleLock(lockDir) {
  const aside = `${lockDir}.stale-${process.pid}-${Date.now()}`;
  try { renameSync(lockDir, aside); } catch { return false; } // 已被他人回收/释放
  try { rmSync(aside, { recursive: true, force: true }); } catch { /* 残骸留待人工清理 */ }
  return true;
}

export function acquireFileLock(lockDir, opts = {}) {
  const key = resolve(lockDir);
  const held = heldFileLocks.get(key);
  if (held) { held.count += 1; return { reentrant: true }; }
  const timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : LOCK_DEFAULT_TIMEOUT_MS;
  const staleMs = typeof opts.staleMs === 'number' ? opts.staleMs : LOCK_DEFAULT_STALE_MS;
  const token = randomBytes(8).toString('hex');
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      mkdirSync(key);
      try { writeFileSync(`${key}/owner.json`, JSON.stringify({ pid: process.pid, at: Date.now(), token })); }
      catch { /* owner 写失败不撤销已抢到的锁：他人按目录龄判残，最坏多等一个 stale 周期 */ }
      heldFileLocks.set(key, { count: 1, token });
      return { reentrant: false };
    } catch (e) {
      if (!e || e.code !== 'EEXIST') throw e;
      const owner = lockOwner(key);
      const ageMs = owner && owner.at ? Date.now() - owner.at : 0;
      const stale = !owner || !pidAlive(owner.pid) || ageMs > staleMs;
      if (stale && stealStaleLock(key)) continue;
      if (Date.now() >= deadline) {
        throw new Error(`[yishu] 获取数据锁超时（${timeoutMs}ms）：${key}（所有者 ${owner ? `pid=${owner.pid}` : '未知'}）——响亮失败，不带锁硬写`);
      }
      sleepMsSync(5 + Math.floor(Math.random() * 15));
    }
  }
}

export function releaseFileLock(lockDir) {
  const key = resolve(lockDir);
  const held = heldFileLocks.get(key);
  if (!held) return;
  held.count -= 1;
  if (held.count > 0) return;
  heldFileLocks.delete(key);
  try {
    const owner = JSON.parse(readFileSync(`${key}/owner.json`, 'utf8'));
    if (!owner || owner.token !== held.token) return; // 锁已被回收易主，绝不拆他人的锁
  } catch { /* owner 读不到：目录可能已被回收，无需再动 */ return; }
  try { unlinkSync(`${key}/owner.json`); } catch { /* 忽略 */ }
  try { rmSync(key, { recursive: true, force: true }); } catch (e) {
    try { console.error(`[yishu] 释放数据锁失败（残锁将由 stale 判据回收）：${key}：${(e && e.message) || e}`); } catch { /* 忽略 */ }
  }
}

export function withFileLock(lockDir, fn, opts) {
  acquireFileLock(lockDir, opts);
  try { return fn(); } finally { releaseFileLock(lockDir); }
}

// 记忆强度：R = exp(-t / S)，S 单位为天（设计方案第 5.2 节）
export function strength(ageDays, stabilityDays) {
  if (ageDays <= 0) return 1;
  return Math.exp(-ageDays / stabilityDays);
}
