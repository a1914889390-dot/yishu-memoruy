// 存储层：纯文件 + JSONL 只追加；整个数据目录可纳入 git 版本管理（设计第 2/11 章）。
// 受控级原文进 vault 加密区；vault 密钥（第 0 章）：
// 优先环境变量 YISHU_VAULT_KEY（base64 的 32 字节），否则用 ~/.yishu/vault.key（0600 自动生成）。
import { mkdirSync, existsSync, readFileSync, writeFileSync, appendFileSync, chmodSync, readdirSync} from 'node:fs';
import { join, dirname} from 'node:path';
import { homedir} from 'node:os';
import { createCipheriv, createDecipheriv, randomBytes} from 'node:crypto';
import { readJsonl, yyyymm, iso} from './util.js';

export class Store {
constructor(dataDir) {
this.dir = dataDir;
this.paths = {
episodic: join(dataDir, 'episodic'),
buffer: join(dataDir, 'buffer'),
semantic: join(dataDir, 'semantic'),
people: join(dataDir, 'people'),
procedural: join(dataDir, 'procedural'),
summaries: join(dataDir, 'summaries'),
vault: join(dataDir, 'vault'),
consolidation: join(dataDir, 'consolidation'),
previews: join(dataDir, 'consolidation', 'previews'),
facts: join(dataDir, 'semantic', 'facts.jsonl'),
personality: join(dataDir, 'personality.json'),
personalityLog: join(dataDir, 'personality.jsonl'),
personaSignals: join(dataDir, 'persona_signals.jsonl'),
affinity: join(dataDir, 'affinity.jsonl'),
affect: join(dataDir, 'affect.jsonl'),
audit: join(dataDir, 'audit.jsonl'),
secretsRef: join(dataDir, 'secrets_ref.jsonl'),
state: join(dataDir, 'state.json'),
// —— 本轮认知系统补齐新增 ——
mood: join(dataDir, 'mood.json'), // 心情状态（当前值 + 基线 + 偏置计数）
moodLog: join(dataDir, 'mood.jsonl'), // 心情变化流水
beliefs: join(dataDir, 'semantic', 'beliefs.jsonl'), // 世界观信念（candidate/active/tension）
semanticCandidates: join(dataDir, 'semantic', 'candidates.jsonl'), // 学习沉淀的语义候选（未晋升不入事实）
influence: join(dataDir, 'influence.jsonl'), // 环境影响总账（人格与世界观共用，防多层同源叠加漂移）
groups: join(dataDir, 'groups.json'), // 群体感情
sealed: join(dataDir, 'sealed.json'), // 封存索引 {events:[], facts:[], people:[]}（情节只追加，故封存走索引）
loops: join(dataDir, 'loops.json'), // 驱动：开放环路
intentions: join(dataDir, 'intentions.json'), // 驱动：意图队列
prospective: join(dataDir, 'prospective.json'), // 预期记忆（未来的意图 + 触发条件）
learning: join(dataDir, 'learning.json'), // 学习：缺口 + 学习队列 + 沉淀记账
capabilities: join(dataDir, 'capabilities.json'), // 元认知：能力清单（"我会什么"）
intuitionLog: join(dataDir, 'intuition.jsonl'), // 直觉：评估与校准流水
focus: join(dataDir, 'focus.json'), // 注意力：当前焦点状态
focusLog: join(dataDir, 'focus.jsonl'), // 注意力：意识流日志
simulations: join(dataDir, 'simulations.jsonl'), // 梦境/预演：独立命名空间，unverified 永久标记
ideas: join(dataDir, 'ideas.json'), // 联想：灵感箱
narrative: join(dataDir, 'narrative.md'), // 自我叙事（自传）
};
for (const d of [this.paths.episodic, this.paths.buffer, this.paths.semantic, this.paths.people,
this.paths.procedural, join(this.paths.procedural, 'candidates'), this.paths.summaries,
this.paths.vault, this.paths.previews]) mkdirSync(d, { recursive: true});
this.state = this._loadState();
}

_loadState() {
if (existsSync(this.paths.state)) {
try { return JSON.parse(readFileSync(this.paths.state, 'utf8'));} catch { /* 损坏则重建 */}
}
return { event_seq: 0, fact_seq: 0, ref_seq: 0, dropped: 0, blocked: 0, held: 0, persisted: 0,
last_consolidated_event_id: null, last_consolidation_at: null};
}
saveState() { writeFileSync(this.paths.state, JSON.stringify(this.state, null, 2));}
nextSeq(kind) { this.state[kind] += 1; return this.state[kind];}

// ---------- 情节流（只追加，按月分卷） ----------
episodicFile(at) { return join(this.paths.episodic, `${yyyymm(at)}.jsonl`);}
appendEvent(ev) {
const file = this.episodicFile(ev.recorded_at);
const before = existsSync(file)? readFileSync(file, 'utf8').split('\n').filter(Boolean).length: 0;
if (!ev.payload_ref) ev.payload_ref = `episodic/${yyyymm(ev.recorded_at)}.jsonl#L${before + 1}`;
appendFileSync(file, JSON.stringify(ev) + '\n');
return ev.payload_ref;
}
readAllEvents() {
const out = [];
let files = [];
try { files = readdirSync(this.paths.episodic).filter((f) => f.endsWith('.jsonl'));} catch { files = [];}
for (const f of files.sort()) out.push(...readJsonl(join(this.paths.episodic, f)));
return out;
}

// ---------- 暂存区（低分事件，等巩固复议） ----------
appendBuffer(item) { appendFileSync(join(this.paths.buffer, 'buffer.jsonl'), JSON.stringify(item) + '\n');}
readBuffer() { return readJsonl(join(this.paths.buffer, 'buffer.jsonl'));}

// ---------- 语义事实 ----------
readFacts() { return readJsonl(this.paths.facts);}
appendFact(fact) { appendFileSync(this.paths.facts, JSON.stringify(fact) + '\n');}
rewriteFacts(facts) { writeFileSync(this.paths.facts, facts.map((f) => JSON.stringify(f)).join('\n') + (facts.length? '\n': ''));}

// ---------- 人物页（JSON 为准，Markdown 为渲染视图） ----------
personJsonPath(id) { return join(this.paths.people, `${id}.json`);}
personMdPath(id) { return join(this.paths.people, `${id}.md`);}
readPerson(id) {
const p = this.personJsonPath(id);
if (!existsSync(p)) return null;
try { return JSON.parse(readFileSync(p, 'utf8'));} catch { return null;}
}
listPeople() {
let files = [];
try { files = readdirSync(this.paths.people);} catch { files = [];}
return files.filter((f) => f.endsWith('.json')).map((f) => this.readPerson(f.slice(0, -5))).filter(Boolean);
}
writePerson(person) {
person.updated_at = iso(new Date());
writeFileSync(this.personJsonPath(person.person_id), JSON.stringify(person, null, 2));
writeFileSync(this.personMdPath(person.person_id), renderPersonMd(person));
}

// ---------- 好感度流水 / 情感标记流 ----------
appendAffinity(entry) { appendFileSync(this.paths.affinity, JSON.stringify(entry) + '\n');}
readAffinity(personId) {
return readJsonl(this.paths.affinity).filter((e) =>!personId || e.person_id === personId);
}
appendAffect(entry) { appendFileSync(this.paths.affect, JSON.stringify(entry) + '\n');}

// ---------- 人格：状态文件（JSON）+ 变更流水（JSONL 只追加）+ 信号缓冲（JSONL，结算后清已结算部分） ----------
readPersonalityFile() {
if (!existsSync(this.paths.personality)) return null;
try { return JSON.parse(readFileSync(this.paths.personality, 'utf8'));} catch { return null;}
}
writePersonalityFile(p) { writeFileSync(this.paths.personality, JSON.stringify(p, null, 2) + '\n');}
appendPersonalityLog(entry) { appendFileSync(this.paths.personalityLog, JSON.stringify(entry) + '\n');}
readPersonalityLog() { return readJsonl(this.paths.personalityLog);}
appendPersonaSignal(sig) { appendFileSync(this.paths.personaSignals, JSON.stringify(sig) + '\n');}
readPersonaSignals() { return readJsonl(this.paths.personaSignals);}
rewritePersonaSignals(signals) { writeFileSync(this.paths.personaSignals, signals.map((s) => JSON.stringify(s)).join('\n') + (signals.length? '\n': ''));}

// ---------- 审计与绝密指针（只记元数据，永不记内容） ----------
appendAudit(entry) { appendFileSync(this.paths.audit, JSON.stringify(entry) + '\n');}
appendSecretRef(ref) { appendFileSync(this.paths.secretsRef, JSON.stringify(ref) + '\n');}

// ---------- 通用 JSON 状态文件 / JSONL 助手（本轮新系统共用） ----------
readJsonFile(file, fallback) {
if (!existsSync(file)) return structuredClone(fallback);
try { const v = JSON.parse(readFileSync(file, 'utf8')); return v ?? structuredClone(fallback);} catch { return structuredClone(fallback);}
}
writeJsonFile(file, obj) { writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');}
appendJsonlFile(file, entry) { appendFileSync(file, JSON.stringify(entry) + '\n');}
readJsonlFile(file) { return readJsonl(file);}
rewriteJsonlFile(file, rows) { writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length? '\n': ''));}

// ---------- 环境影响总账（人格结算与世界观候选共用一本账，防多层同源叠加漂移） ----------
appendInfluence(entry) { appendFileSync(this.paths.influence, JSON.stringify(entry) + '\n');}
readInfluence() { return readJsonl(this.paths.influence);}

// ---------- 封存索引（封存 = 全管线隔离；情节流只追加不改写，故用索引实现） ----------
readSealedIndex() {
const idx = this.readJsonFile(this.paths.sealed, { events: [], facts: [], people: [] });
return { events: idx.events || [], facts: idx.facts || [], people: idx.people || [] };
}
writeSealedIndex(idx) { this.writeJsonFile(this.paths.sealed, idx);}
isSealed(kind, id) {
if (!id) return false;
const idx = this.readSealedIndex();
const list = kind === 'event'? idx.events: kind === 'fact'? idx.facts: kind === 'person'? idx.people: [];
return list.includes(id);
}

// ---------- vault：受控级加密存储 ----------
_vaultKey() {
if (process.env.YISHU_VAULT_KEY) return Buffer.from(process.env.YISHU_VAULT_KEY, 'base64');
const keyPath = join(homedir(), '.yishu', 'vault.key');
if (existsSync(keyPath)) return Buffer.from(readFileSync(keyPath, 'utf8').trim(), 'base64');
const key = randomBytes(32);
mkdirSync(dirname(keyPath), { recursive: true});
writeFileSync(keyPath, key.toString('base64'), { mode: 0o600});
try { chmodSync(keyPath, 0o600);} catch { /* 个别平台忽略 */}
return key;
}
vaultPut(id, obj) {
const key = this._vaultKey();
const iv = randomBytes(12);
const cipher = createCipheriv('aes-256-gcm', key, iv);
const data = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
const blob = { v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64')};
writeFileSync(join(this.paths.vault, `${id}.json`), JSON.stringify(blob));
}
vaultGet(id) {
const file = join(this.paths.vault, `${id}.json`);
if (!existsSync(file)) return null;
const blob = JSON.parse(readFileSync(file, 'utf8'));
const decipher = createDecipheriv('aes-256-gcm', this._vaultKey(), Buffer.from(blob.iv, 'base64'));
decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
const data = Buffer.concat([decipher.update(Buffer.from(blob.data, 'base64')), decipher.final()]);
return JSON.parse(data.toString('utf8'));
}
}

export function renderPersonMd(p) {
const rel = p.relationship || {};
const lines = [];
lines.push(`# ${p.name}（${p.person_id}）`);
lines.push('');
lines.push('## 身份锚点');
lines.push(`- 关系：${p.relation || '未注明'}`);
lines.push(`- 别名/指代：${(p.aliases || []).join('、') || '无'}`);
lines.push(`- 人物层级：${p.tier || 'new'}`);
lines.push('');
lines.push('## 稳定特质（每项带来源）');
if ((p.traits || []).length) for (const t of p.traits) lines.push(`- ${t.text}（来源：${t.source_event_id || '手工录入'}）`);
else lines.push('- （暂无）');
lines.push('');
lines.push('## 边界标记');
if ((p.boundaries || []).length) for (const b of p.boundaries) lines.push(`- ${b}`);
else lines.push('- （暂无）');
lines.push('');
lines.push('## 关系状态');
lines.push(`- 好感度：${p.affinity}（基准 50${p.affinity_frozen? '，已冻结': ''}）`);
lines.push(`- 亲近度：${rel.closeness?? '未评'}　信任度：${rel.trust?? '未评'}`);
lines.push(`- 最近互动：${p.last_interaction_at || '无记录'}`);
lines.push(`- 互动趋势：${rel.trend || '稳定'}`);
lines.push('');
lines.push('## 未了事项');
const loops = (p.open_loops || []).filter((l) =>!l.done);
if (loops.length) for (const l of loops) lines.push(`- ${l.text}${l.due_at? `（到期：${l.due_at}）`: ''}（来源：${l.source_event_id || '—'}）`);
else lines.push('- （暂无）');
lines.push('');
lines.push('## 近期情感标记');
const affs = (p.recent_affects || []).slice(-5);
if (affs.length) for (const a of affs) lines.push(`- ${a.at}：效价 ${a.valence}，强度 ${a.intensity}${a.label? `，${a.label}`: ''}（事件 ${a.event_id}）`);
else lines.push('- （暂无）');
lines.push('');
lines.push(`> 更新时间：${p.updated_at || ''}。好感度每次增减见 affinity.jsonl，可查、可改、可回滚。`);
return lines.join('\n') + '\n';
}
