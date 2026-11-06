// speaker-cli.cjs — 忆枢 QQ 听觉二期：声纹向量脚本（参考实现，部署时拷到忆枢根目录 tools/speaker/ 下）
//
// 背景：转写只能回答「说了什么」，回答不了「是谁在说」。本脚本用 sherpa-onnx 的
// SpeakerEmbeddingExtractor + CAM++（3D-Speaker 中文 200k）给 16kHz wav 提 192 维
// 声纹向量；插件（packages/dsh-plugin/src/qq.ts）维护主人声纹画像（运行均值），
// 把每条主人语音与画像的余弦相似度记进台账。本轮只记录、只校准——不拦截、不改回复
// （spike 实测：同人短句余弦仅 0.217、异人 -0.086，方向对但弱，只能当软信号）。
//
// ⚠ 模型文件纪律（spike 血泪）：必须用 csukuangfj 官方发布、带 sherpa 元数据的
// campplus onnx 文件。社区自行导出的同名文件会让 sherpa 原生层
// （进程级崩溃，JS 层 try/catch 兜不住）——本脚本作为独立子进程运行正是为了把
// 这类风险关在插件进程之外：它崩了，插件只当「本条没提到向量」。
//
// 依赖（本脚本不自带、不下载，部署时按布局放好）：
// tools/sherpa/node_modules/sherpa-onnx-node ← sherpa-onnx-node 2.0.1（与转写同一套）
// tools/speaker/campplus.onnx ← 官方 CAM++（约 28MB，3dspeaker
// speech_campplus_sv_zh-cn_16k-common）
// tools/speaker/speaker-cli.cjs ← 本脚本
//
// 用法：node speaker-cli.cjs -f <wav16k> [--model <onnx>]
// 契约：成功 → stdout 只输出一行 JSON {"embedding":[192 个浮点]}（保留 6 位小数），
// 以 0 退出；任何失败 → 原因写 stderr 并以 1 退出（stdout 不出东西）。
'use strict';

const fs = require('node:fs');
const path = require('node:path');

function fail(msg) {
console.error(`speaker-cli: ${msg}`);
process.exit(1);
}

function parseArgs(argv) {
const out = { file: '', model: ''};
for (let i = 0; i < argv.length; i++) {
const a = argv[i];
if (a === '-f') out.file = String(argv[++i] || '');
else if (a === '--model') out.model = String(argv[++i] || '');
}
return out;
}

// sherpa-onnx-node 的候选位置：忆枢 tools 布局（<tools>/sherpa/node_modules/…）；
// 本脚本部署在 tools/speaker/ 下，tools 根即 __dirname 的父级。
function loadSherpa() {
const cands = [];
if (process.env.YISHU_SHERPA_PATH) cands.push(process.env.YISHU_SHERPA_PATH);
cands.push(path.join(__dirname, '..', 'sherpa', 'node_modules', 'sherpa-onnx-node'));
cands.push('sherpa-onnx-node');
let lastErr = null;
for (const c of cands) {
try { return require(c);} catch (e) { lastErr = e;}
}
fail(`sherpa-onnx-node 加载失败（候选：${cands.join(' | ')}）：${lastErr && lastErr.message? lastErr.message: lastErr}`);
}

// 极简 PCM16 wav 解析（同 tag-cli.cjs；sherpa.readWave 不可用时兜底）
function readWaveFallback(file) {
const b = fs.readFileSync(file);
if (b.length < 44 || b.toString('latin1', 0, 4)!== 'RIFF' || b.toString('latin1', 8, 12)!== 'WAVE') throw new Error('不是标准 wav');
let sampleRate = 0; let channels = 1; let bits = 0; let dataOff = -1; let dataLen = 0;
for (let i = 12; i + 8 <= b.length;) {
const id = b.toString('latin1', i, i + 4);
const size = b.readUInt32LE(i + 4);
if (id === 'fmt ') {
const fmt = b.readUInt16LE(i + 8);
if (fmt!== 1) throw new Error(`只支持 PCM wav（fmt=${fmt}）`);
channels = b.readUInt16LE(i + 10);
sampleRate = b.readUInt32LE(i + 12);
bits = b.readUInt16LE(i + 22);
} else if (id === 'data') { dataOff = i + 8; dataLen = Math.min(size, b.length - dataOff); break;}
i += 8 + size + (size % 2);
}
if (!sampleRate || bits!== 16 || dataOff < 0) throw new Error('wav 头不完整或不是 16bit PCM');
const frames = Math.floor(dataLen / 2 / channels);
const samples = new Float32Array(frames);
for (let f = 0; f < frames; f++) {
let sum = 0;
for (let c = 0; c < channels; c++) sum += b.readInt16LE(dataOff + (f * channels + c) * 2);
samples[f] = sum / channels / 32768;
}
return { samples, sampleRate};
}

function main() {
const args = parseArgs(process.argv.slice(2));
if (!args.file) fail('用法：node speaker-cli.cjs -f <wav16k> [--model <onnx>]');
const model = args.model || path.join(__dirname, 'campplus.onnx');
if (!fs.existsSync(args.file)) fail(`输入不存在：${args.file}`);
if (!fs.existsSync(model)) fail(`声纹模型不存在：${model}`);

const sherpa = loadSherpa();
let wave;
try {
wave = typeof sherpa.readWave === 'function'? sherpa.readWave(args.file): readWaveFallback(args.file);
} catch (e) { fail(`读 wav 失败（${args.file}）：${e && e.message? e.message: e}`);}
if (!wave ||!wave.samples ||!wave.samples.length) fail('wav 无样本');

let emb;
try {
const extractor = new sherpa.SpeakerEmbeddingExtractor({ model, numThreads: 2, provider: 'cpu', debug: 0});
const stream = extractor.createStream();
stream.acceptWaveform({ samples: wave.samples, sampleRate: wave.sampleRate});
emb = extractor.compute(stream);
} catch (e) { fail(`声纹提取失败：${e && e.message? e.message: e}`);}

const arr = Array.from(emb || [], (x) => Number(x));
if (!arr.length || arr.some((x) =>!Number.isFinite(x))) fail('声纹向量为空或含非数');
const rounded = arr.map((x) => Math.round(x * 1e6) / 1e6);
process.stdout.write(JSON.stringify({ embedding: rounded}) + '\n');
}

main();
