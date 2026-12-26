// 存储层：纯文件 + JSONL 只追加；整个数据目录可纳入 git 版本管理（设计第 2/11 章）。
// 受控级原文进 vault 加密区；vault 密钥（第 0 章）：
// 优先环境变量 YISHU_VAULT_KEY（base64 的 32 字节），否则用 ~/.yishu/vault.key（0600 自动生成）。
import { mkdirSync, existsSync, readFileSync, appendFileSync, chmodSync, readdirSync, statSync, openSync, readSync, closeSync} from 'node:fs';
import { join, dirname, basename} from 'node:path';
import { homedir} from 'node:os';
import { createCipheriv, createDecipheriv, randomBytes} from 'node:crypto';
import { readJsonl, yyyymm, iso, writeFileAtomic, quarantineCorruptFile, withFileLock} from './util.js';

export class Store {
static SKIP_WRITE = Symbol('yishu-skip-write'); // update* 助手的 mutator 返回它 = 本次只读不写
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
prospectiveShadow: join(dataDir, 'prospective_shadow.json'), // 前瞻影子评估计数（P1 #9a：只记账不改账，独立文件防 state 跨进程合并覆盖）
learning: join(dataDir, 'learning.json'), // 学习：缺口 + 学习队列 + 沉淀记账
capabilities: join(dataDir, 'capabilities.json'), // 元认知：能力清单（"我会什么"）
intuitionLog: join(dataDir, 'intuition.jsonl'), // 直觉：评估与校准流水
focus: join(dataDir, 'focus.json'), // 注意力：当前焦点状态
focusLog: join(dataDir, 'focus.jsonl'), // 注意力：意识流日志
simulations: join(dataDir, 'simulations.jsonl'), // 梦境/预演：独立命名空间，unverified 永久标记
ideas: join(dataDir, 'ideas.json'), // 联想：灵感箱
busQueue: join(dataDir, 'bus-queue.json'), // 事件总线优先队列落盘（P3 #14 / A25：重启恢复排队与去重窗）
lessons: join(dataDir, 'semantic', 'lessons.jsonl'), // 教训账（P3 #14 / N11：Reflexion 式第一人称教训，只追加）
tombstones: join(dataDir, 'tombstones.jsonl'), // 遗忘墓碑（P3 #14 / A24：真删除只留 id/类别/时刻/原因，零内容）
temper: join(dataDir, 'temper.json'), // 脾气账（N7 片 1 · C 件：per-person grievance/tier/修复窗 + 已评估 prospective 结局，影子与真行共用一本账）
disappointLog: join(dataDir, 'disappointments.jsonl'), // 失望流水（N7 片 1 · C 件：每笔失望含影子笔落账可查，周带观测与回放靠它）
forgetShadow: join(dataDir, 'forget-shadow.json'), // 遗忘律影子快照（N7 片 1 · A 件：夜间批算的三通道值全量快照，只读对账用）
narrative: join(dataDir, 'narrative.md'), // 自我叙事（自传）
narrativeHistory: join(dataDir, 'narrative-history'), // 自传历史版本（P1 #7a：覆盖前归档，只记她自己的叙事文件；目录懒建，归档失败不拦更新）
};
for (const d of [this.paths.episodic, this.paths.buffer, this.paths.semantic, this.paths.people,
this.paths.procedural, join(this.paths.procedural, 'candidates'), this.paths.summaries,
this.paths.vault, this.paths.previews]) mkdirSync(d, { recursive: true});
this._sealedCache = null; // 封存索引进程内缓存（批2 / A36）：{ key, idx }，key = 文件 mtime:size
// 热路径行缓存（P3 #13 / A22）：情节/事实全量读改为进程内缓存 + 增量尾解析。
// 每份缓存条目记 { ino, size, mtimeMs, byteLen, rows }：ino 识整表换写（原子
// rename 必换 ino）、size/mtime 识追加、byteLen 是已消费到的字节偏移（只消费
// 到最后一个完整换行为止，残行留待写完再吃）。跨进程写者在下一次读时经
// stat 对账被感知：同 ino 增长走尾解析，其余一律整文件重读，绝不凭缓存猜。
this._eventsCache = new Map(); // 月卷文件名 -> 条目
this._factsCache = null; // facts.jsonl 的条目
this._eventLineCounts = new Map(); // 月卷全路径 -> { size, count }（appendEvent 行号缓存）
this.state = this._loadState();
// 批4 / A1：跨进程锁（dataDir 级一把）+ state 同步基线。_stateBase 是本进程上次与
// 盘面同步时的 state 快照，saveState/nextSeq 在锁内按「序号取 max、统计量按增量」
// 与盘面合并——别的进程推进过的序号永不回退、别人记的账永不被本进程的旧副本冲掉。
this.lockPath = join(dataDir, '.core.lock');
this._stateBase = structuredClone(this.state);
this.SKIP_WRITE = Store.SKIP_WRITE; // 实例侧别名，供各模块的 mutator 引用
}

// 批4 / A1：数据临界区串行化入口。锁是可重入的（util 层按进程计数），复合操作
// （如 applyPreview）套外层锁后，内层各原语的锁自动变 no-op。
withLock(fn) { return withFileLock(this.lockPath, fn); }

// 坏档告警（批2 / A2）：解析失败先隔离坏档，再双通道留痕——stderr 日志 + 审计流水
// （面板 /api/audit 可见）。绝不静默重置。返回备份路径或 null。
_corruptAlarm(file, err) {
const bak = quarantineCorruptFile(file);
const msg = `状态文件解析失败，已隔离坏档并以默认值启动：${file}${bak ? ` -> ${bak}` : '（隔离改名失败）'}：${(err && err.message) || err}`;
try { console.error(`[yishu] ${msg}`);} catch { /* 忽略 */ }
try { this.appendAudit({ at: iso(new Date()), kind: 'corrupt_file_quarantined', file: basename(file), backup: bak ? basename(bak) : null, error: String((err && err.message) || err) });} catch { /* 审计写不进也不拦启动 */ }
return bak;
}

_defaultState() {
return { event_seq: 0, fact_seq: 0, ref_seq: 0, dropped: 0, blocked: 0, held: 0, persisted: 0,
last_consolidated_event_id: null, last_consolidation_at: null};
}
_loadState() {
if (existsSync(this.paths.state)) {
try { return JSON.parse(readFileSync(this.paths.state, 'utf8'));} catch (e) { this._corruptAlarm(this.paths.state, e); }
}
return this._defaultState();
}
// 锁内专用：以盘面为准重读 state（坏档走既有隔离告警口径）。
_readDiskState() {
if (existsSync(this.paths.state)) {
try { const v = JSON.parse(readFileSync(this.paths.state, 'utf8')); if (v && typeof v === 'object') return v; } catch (e) { this._corruptAlarm(this.paths.state, e); }
}
return this._defaultState();
}
// 锁内合并（批4 / A1 的「seq 合并」）：
// - *_seq 序号：max(盘面, 内存)——只增不减，任何进程分配过的号永不重发；
// - persisted/held/dropped/blocked 统计量：盘面 + 本进程自上次同步以来的增量
//   （基线 _stateBase），别人的进账不被旧副本冲掉、自己的也不丢；
// - last_consolidated_event_id：按事件序号取较新者（巩固点只许前进）；
//   last_consolidation_at 取较晚时刻；
// - 其余键：并集，冲突时以本进程内存为准（同版本代码键集一致，实际不冲突）。
_mergeDiskState(disk) {
const mem = this.state, base = this._stateBase || {}, out = { ...disk };
for (const k of Object.keys(mem)) {
if (k.endsWith('_seq')) {
out[k] = Math.max(typeof disk[k] === 'number' ? disk[k] : 0, typeof mem[k] === 'number' ? mem[k] : 0);
} else if (k === 'persisted' || k === 'held' || k === 'dropped' || k === 'blocked') {
const d = (typeof mem[k] === 'number' ? mem[k] : 0) - (typeof base[k] === 'number' ? base[k] : 0);
out[k] = (typeof disk[k] === 'number' ? disk[k] : 0) + Math.max(0, d);
} else if (k === 'last_consolidated_event_id') {
const dSeq = Store.eventSeqOf(disk[k]), mSeq = Store.eventSeqOf(mem[k]);
out[k] = mSeq > dSeq ? mem[k] : (disk[k] != null ? disk[k] : mem[k]);
} else if (k === 'last_consolidation_at') {
out[k] = String(mem[k] || '') > String(disk[k] || '') ? mem[k] : (disk[k] != null ? disk[k] : mem[k]);
} else {
out[k] = mem[k];
}
}
this.state = out;
return out;
}
static eventSeqOf(id) { const m = /_(\d+)$/.exec(id || ''); return m ? Number(m[1]) : 0; }
// 锁内落盘 + 同步基线推进（调用方必须已持锁）。
_persistStateLocked() {
writeFileAtomic(this.paths.state, JSON.stringify(this.state, null, 2));
this._stateBase = structuredClone(this.state);
}
saveState() {
return this.withLock(() => { this._mergeDiskState(this._readDiskState()); this._persistStateLocked(); });
}
// 序号分配（批4 / A1 保底线）：锁内重读盘面、合并后续号——跨进程全局单调，
// event_id / sem_* / pros_* 等全部账本 ID 因此全局唯一，不再撞号。
// seedIfAbsent：盘面与内存都没有该计数器时（如本批新增的 belief_seq/preview_seq）
// 先播种再递增，保证与存量旧格式 ID 不重号。
nextSeq(kind, seedIfAbsent) {
return this.withLock(() => {
this._mergeDiskState(this._readDiskState());
if (typeof this.state[kind] !== 'number') this.state[kind] = typeof seedIfAbsent === 'number' ? seedIfAbsent : 0;
this.state[kind] += 1;
const v = this.state[kind];
this._persistStateLocked();
return v;
});
}

// ---------- 情节流（只追加，按月分卷） ----------
// 行缓存助手（P3 #13 / A22）：与 readJsonl 同容忍口径（坏行跳过），但按字节记账。
_statOrNull(path) { try { return statSync(path);} catch { return null; } }
// 整文件读：只消费到最后一个完整换行处，返回 { rows, byteLen }。落盘行恒以
// '\n' 收尾，未收尾的尾巴只可能是写一半的残行——留待下次对账再吃，与旧行为
// 的差别仅在残行窗口（旧实现每次整读会把残行也试着解析，残行多半解析失败被跳过）。
_readJsonlCounted(path) {
const buf = readFileSync(path);
const lastNl = buf.lastIndexOf(0x0a);
const consumed = lastNl >= 0 ? lastNl + 1 : 0;
const rows = [];
if (consumed) {
for (const line of buf.subarray(0, consumed).toString('utf8').split('\n')) {
const s = line.trim();
if (!s) continue;
try { rows.push(JSON.parse(s));} catch { /* 跳过损坏行，同 readJsonl */ }
}
}
return { rows, byteLen: consumed };
}
// 增量尾解析：从 entry.byteLen 读到 toSize，只消费完整行，成功返回 true 并已
// 把新行并入 entry.rows、byteLen 前移。读不到/无完整行返回 false（调用方整读兜底）。
_parseTailInto(path, entry, toSize) {
const len = toSize - entry.byteLen;
if (len <= 0) return false;
let fd;
try { fd = openSync(path, 'r');} catch { return false; }
try {
const buf = Buffer.alloc(len);
const got = readSync(fd, buf, 0, len, entry.byteLen);
const slice = buf.subarray(0, got);
const lastNl = slice.lastIndexOf(0x0a);
if (lastNl < 0) return false;
const rows = [];
for (const line of slice.subarray(0, lastNl + 1).toString('utf8').split('\n')) {
const s = line.trim();
if (!s) continue;
try { rows.push(JSON.parse(s));} catch { /* 跳过损坏行，同 readJsonl */ }
}
entry.rows.push(...rows);
entry.byteLen += lastNl + 1;
return true;
} catch { return false; } finally { try { closeSync(fd);} catch { /* 已关 */ } }
}
episodicFile(at) { return join(this.paths.episodic, `${yyyymm(at)}.jsonl`);}
appendEvent(ev) {
// 批4 / A1：payload_ref 的行号必须在锁内数——两进程并发数行数会撞出同一行号。
// P3 #13 / A22：行数改缓存——本进程上次落盘时的 (size, count) 与当前 stat
// 严丝合缝才用缓存值（O(1)），对不上（他进程写过/首写）才整读数行（旧行为），
// 写入后同步推进缓存与事件行缓存。行号语义与旧实现逐字一致。
return this.withLock(() => {
const file = this.episodicFile(ev.recorded_at);
const st0 = this._statOrNull(file);
const size0 = st0 ? st0.size : 0;
const lc = this._eventLineCounts.get(file);
let before;
if (lc && lc.size === size0) before = lc.count;
else before = st0 ? readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0;
if (!ev.payload_ref) ev.payload_ref = `episodic/${yyyymm(ev.recorded_at)}.jsonl#L${before + 1}`;
const line = JSON.stringify(ev) + '\n';
appendFileSync(file, line);
const size1 = size0 + Buffer.byteLength(line);
this._eventLineCounts.set(file, { size: size1, count: before + 1 });
// 事件行缓存同步并入：缓存消费点恰在本次追加前的 EOF 时才安全并入。
const ec = this._eventsCache.get(basename(file));
if (ec && ec.byteLen === size0) {
ec.rows.push(ev);
ec.byteLen = size1;
ec.size = size1;
const st1 = this._statOrNull(file);
if (st1) { ec.ino = st1.ino; ec.mtimeMs = st1.mtimeMs; }
}
return ev.payload_ref;
});
}
readAllEvents() {
// P3 #13 / A22：逐月卷走行缓存——未变的卷零读盘，他进程追加的卷只尾解析
// 新增字节，整表换写（ino 变）/缩短/对不上账的卷整读兜底。拼接顺序与旧
// 实现一致（文件名升序），返回新数组（调用方可排序/过滤），行对象与缓存共享
// （事件落盘不可变，全仓消费方只读）。
let files = [];
try { files = readdirSync(this.paths.episodic).filter((f) => f.endsWith('.jsonl')).sort();} catch { files = [];}
const alive = new Set(files);
for (const k of [...this._eventsCache.keys()]) if (!alive.has(k)) this._eventsCache.delete(k);
const out = [];
for (const f of files) {
const path = join(this.paths.episodic, f);
const st = this._statOrNull(path);
if (!st) { this._eventsCache.delete(f); continue; }
const c = this._eventsCache.get(f);
if (c && c.ino === st.ino && c.size === st.size && c.byteLen === st.size && c.mtimeMs === st.mtimeMs) {
out.push(...c.rows);
continue;
}
if (c && c.ino === st.ino && st.size >= c.byteLen && this._parseTailInto(path, c, st.size)) {
c.size = st.size;
c.mtimeMs = st.mtimeMs;
out.push(...c.rows);
continue;
}
const { rows, byteLen } = this._readJsonlCounted(path);
this._eventsCache.set(f, { ino: st.ino, size: st.size, mtimeMs: st.mtimeMs, byteLen, rows });
out.push(...rows);
}
return out;
}

// ---------- 暂存区（低分事件，等巩固复议） ----------
appendBuffer(item) { appendFileSync(join(this.paths.buffer, 'buffer.jsonl'), JSON.stringify(item) + '\n');}
readBuffer() { return readJsonl(join(this.paths.buffer, 'buffer.jsonl'));}

// ---------- 语义事实 ----------
// P3 #13 / A22：单文件行缓存，机制与 readAllEvents 同构（ino 识整表换写、
// size/mtime 识追加、byteLen 只消费完整行）。返回数组副本：consolidate 的
// 读-改-写回流会 push/原地改行，数组本体不能与缓存共享（行对象共享安全——
// 改行后必经 rewriteFacts 落盘，该函数同步刷新缓存，见下）。
readFacts() {
const st = this._statOrNull(this.paths.facts);
if (!st) { this._factsCache = null; return []; }
const c = this._factsCache;
if (c && c.ino === st.ino) {
if (c.size === st.size && c.byteLen === st.size && c.mtimeMs === st.mtimeMs) return [...c.rows];
if (st.size >= c.byteLen && this._parseTailInto(this.paths.facts, c, st.size)) {
c.size = st.size;
c.mtimeMs = st.mtimeMs;
return [...c.rows];
}
}
const { rows, byteLen } = this._readJsonlCounted(this.paths.facts);
this._factsCache = { ino: st.ino, size: st.size, mtimeMs: st.mtimeMs, byteLen, rows };
return [...rows];
}
appendFact(fact) {
const line = JSON.stringify(fact) + '\n';
appendFileSync(this.paths.facts, line);
// 本进程追加后同步缓存：追加前缓存消费点恰为盘面 EOF（字节账严丝合缝）才
// 直接并入；对不上账（他进程刚写过）作废缓存，下次读整读兜底，绝不漏行。
const c = this._factsCache;
if (c) {
const st = this._statOrNull(this.paths.facts);
if (st && st.ino === c.ino && c.byteLen + Buffer.byteLength(line) === st.size) {
c.rows.push(fact);
c.byteLen = st.size;
c.size = st.size;
c.mtimeMs = st.mtimeMs;
} else this._factsCache = null;
}
}
rewriteFacts(facts) {
writeFileAtomic(this.paths.facts, facts.map((f) => JSON.stringify(f)).join('\n') + (facts.length? '\n': ''));
// 整表换写后缓存即新内容（调用方正是以 readFacts 返回为底本改写的同一批行）：
// 直接以落盘字节账刷新条目，下次读零读盘；stat 取不到则作废缓存走整读兜底。
const st = this._statOrNull(this.paths.facts);
if (st) this._factsCache = { ino: st.ino, size: st.size, mtimeMs: st.mtimeMs, byteLen: st.size, rows: [...facts] };
else this._factsCache = null;
}

// ---------- 人物页（JSON 为准，Markdown 为渲染视图） ----------
personJsonPath(id) { return join(this.paths.people, `${id}.json`);}
personMdPath(id) { return join(this.paths.people, `${id}.md`);}
readPerson(id) {
const p = this.personJsonPath(id);
if (!existsSync(p)) return null;
try { return JSON.parse(readFileSync(p, 'utf8'));} catch (e) { this._corruptAlarm(p, e); return null;}
}
listPeople() {
let files = [];
try { files = readdirSync(this.paths.people);} catch { files = [];}
return files.filter((f) => f.endsWith('.json')).map((f) => this.readPerson(f.slice(0, -5))).filter(Boolean);
}
writePerson(person) {
person.updated_at = iso(new Date());
writeFileAtomic(this.personJsonPath(person.person_id), JSON.stringify(person, null, 2));
writeFileAtomic(this.personMdPath(person.person_id), renderPersonMd(person));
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
try { return JSON.parse(readFileSync(this.paths.personality, 'utf8'));} catch (e) { this._corruptAlarm(this.paths.personality, e); return null;}
}
writePersonalityFile(p) { writeFileAtomic(this.paths.personality, JSON.stringify(p, null, 2) + '\n');}
appendPersonalityLog(entry) { appendFileSync(this.paths.personalityLog, JSON.stringify(entry) + '\n');}
readPersonalityLog() { return readJsonl(this.paths.personalityLog);}
appendPersonaSignal(sig) { appendFileSync(this.paths.personaSignals, JSON.stringify(sig) + '\n');}
readPersonaSignals() { return readJsonl(this.paths.personaSignals);}
rewritePersonaSignals(signals) { writeFileAtomic(this.paths.personaSignals, signals.map((s) => JSON.stringify(s)).join('\n') + (signals.length? '\n': ''));}

// ---------- 审计与绝密指针（只记元数据，永不记内容） ----------
appendAudit(entry) { appendFileSync(this.paths.audit, JSON.stringify(entry) + '\n');}
appendSecretRef(ref) { appendFileSync(this.paths.secretsRef, JSON.stringify(ref) + '\n');}

// ---------- 总线队列落盘 / 教训账 / 遗忘墓碑（P3 #14） ----------
// A25：bus 队列快照（items+history+seq）整表原子写；读坏/缺失一律 null——
// 总线恢复失败必须降级为「空队列启动」（旧行为），绝不拦主流程。
readBusQueue() {
if (!existsSync(this.paths.busQueue)) return null;
try { const v = JSON.parse(readFileSync(this.paths.busQueue, 'utf8')); return (v && Array.isArray(v.items)) ? v: null;} catch { return null; }
}
writeBusQueue(obj) { writeFileAtomic(this.paths.busQueue, JSON.stringify(obj));}
// N11：教训账只追加（过期只在读取侧过滤，账不删改）。
appendLesson(entry) { appendFileSync(this.paths.lessons, JSON.stringify(entry) + '\n');}
readLessons() { return readJsonl(this.paths.lessons);}
// A24：墓碑只记 id/类别/时刻/原因/级联计数，零内容（第 0 章：删要留账，账不留内容）。
appendTombstone(entry) { appendFileSync(this.paths.tombstones, JSON.stringify(entry) + '\n');}
readTombstones() { return readJsonl(this.paths.tombstones);}
// A24：整卷重写（真删除）后同步作废本进程的事件行缓存与行号缓存——
// 缓存条目按 ino 本会在下一次读时对不上账走整读兜底，这里显式作废是不
// 给「同进程刚删完又读到旧行」留任何窗口。
invalidateEventCaches(monthFileName, monthFilePath) {
if (monthFileName) this._eventsCache.delete(monthFileName);
if (monthFilePath) this._eventLineCounts.delete(monthFilePath);
}

// ---------- 通用 JSON 状态文件 / JSONL 助手（本轮新系统共用） ----------
readJsonFile(file, fallback) {
if (!existsSync(file)) return structuredClone(fallback);
try { const v = JSON.parse(readFileSync(file, 'utf8')); return v ?? structuredClone(fallback);} catch (e) { this._corruptAlarm(file, e); return structuredClone(fallback);}
}
writeJsonFile(file, obj) { writeFileAtomic(file, JSON.stringify(obj, null, 2) + '\n');}
// 批4 / A1：整表「读-改-写」收口助手——锁内以盘面为准新鲜读、mutator 原地改、
// 写回。mutator 的返回值即本函数返回值（业务结果对象）；mutator 返回 SKIP_WRITE
// 时只读不写（校验失败等场景）。此前各模块是「读一份、改、整表写回」，跨进程时
// 后写者会整表覆盖先写者（丢写）；收口后读与写之间无人能插队。
updateJsonFile(file, fallback, mutator) {
return this.withLock(() => {
const cur = this.readJsonFile(file, fallback);
const out = mutator(cur);
if (out !== Store.SKIP_WRITE) this.writeJsonFile(file, cur);
return out;
});
}
// 同上，对象是 JSONL 全量重写型账本（beliefs / 语义候选等）。
updateJsonlFile(file, mutator) {
return this.withLock(() => {
const rows = readJsonl(file);
const out = mutator(rows);
if (out !== Store.SKIP_WRITE) this.rewriteJsonlFile(file, rows);
return out;
});
}
// 人物页单条 RMW：锁内新鲜读 → mutator 改 → 写回；人物不存在返回 null（mutator 不执行）。
updatePerson(id, mutator) {
return this.withLock(() => {
const p = this.readPerson(id);
if (!p) return null;
const out = mutator(p);
if (out !== Store.SKIP_WRITE) this.writePerson(p);
return out === undefined ? p : out;
});
}
appendJsonlFile(file, entry) { appendFileSync(file, JSON.stringify(entry) + '\n');}
readJsonlFile(file) { return readJsonl(file);}
rewriteJsonlFile(file, rows) { writeFileAtomic(file, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length? '\n': ''));}

// ---------- 环境影响总账（人格结算与世界观候选共用一本账，防多层同源叠加漂移） ----------
appendInfluence(entry) { appendFileSync(this.paths.influence, JSON.stringify(entry) + '\n');}
readInfluence() { return readJsonl(this.paths.influence);}

// ---------- 封存索引（封存 = 全管线隔离；情节流只追加不改写，故用索引实现） ----------
// 批2 / A36：封存索引进程内缓存——原实现 isSealed 每次调用都整文件读盘解析，
// 检索/简报逐条调用即 O(条目数) 次读盘。缓存以文件 mtime:size 为键失效（其他
// 进程改了索引也能感知），本进程写入走 writeSealedIndex 主动刷新。
readSealedIndex() {
// 返回深拷贝，保持旧语义（每次读都是独立对象，调用方原地改也不污染缓存/盘面）
return structuredClone(this._sealedIndexCached());
}
_sealedKey() {
try { const st = statSync(this.paths.sealed); return `${st.mtimeMs}:${st.size}`;} catch { return 'missing';}
}
_sealedIndexCached() {
const key = this._sealedKey();
if (this._sealedCache && this._sealedCache.key === key) return this._sealedCache.idx;
const raw = this.readJsonFile(this.paths.sealed, { events: [], facts: [], people: [] });
const idx = { events: raw.events || [], facts: raw.facts || [], people: raw.people || [] };
// 读后重取键：坏档被 readJsonFile 隔离改名时盘面已变，缓存键按隔离后的实际状态记
this._sealedCache = { key: this._sealedKey(), idx };
return idx;
}
writeSealedIndex(idx) { this.writeJsonFile(this.paths.sealed, idx);
// 写入方主动失效/刷新（批2 / A36）：缓存直接换成本次写入内容，键按落盘后 mtime:size 重取
this._sealedCache = { key: this._sealedKey(), idx: { events: idx.events || [], facts: idx.facts || [], people: idx.people || [] } };
}
isSealed(kind, id) {
if (!id) return false;
const idx = this._sealedIndexCached();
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
writeFileAtomic(keyPath, key.toString('base64'), { mode: 0o600});
try { chmodSync(keyPath, 0o600);} catch { /* 个别平台忽略 */}
return key;
}
vaultPut(id, obj) {
const key = this._vaultKey();
const iv = randomBytes(12);
const cipher = createCipheriv('aes-256-gcm', key, iv);
const data = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
const blob = { v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64')};
writeFileAtomic(join(this.paths.vault, `${id}.json`), JSON.stringify(blob));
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
