// 基础工具：时间、ID、分词、相似度、JSONL 读写。仅用 Node 标准库。
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';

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

// 记忆强度：R = exp(-t / S)，S 单位为天（设计方案第 5.2 节）
export function strength(ageDays, stabilityDays) {
  if (ageDays <= 0) return 1;
  return Math.exp(-ageDays / stabilityDays);
}
