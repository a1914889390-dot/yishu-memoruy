// tag-cli.cjs — 忆枢 QQ 听觉二期：声音事件标注脚本（参考实现，部署时拷到忆枢根目录 tools/tagging/ 下）
//
// 背景：转写模型（SenseVoice 一类）只会「听字」，分不清环境音，还会对纯声音硬编文本
// （2026-11-06 真机取证：咳嗽语音被转成 "." / "Good."）。本脚本用 sherpa-onnx 的
// AudioTagging（zipformer-small，AudioSet 527 类）给 16kHz wav 打声音事件标签，
// 插件（packages/dsh-plugin/src/qq.ts 的 decideVoiceEvent）据此判定：纯声音（咳嗽 /
// 清嗓 / 喷嚏…）按事件进会话、丢弃幻听转写；说话带强笑 / 哭事件则附一句色彩注记。
//
// 依赖（本脚本不自带、不下载，部署时按布局放好）：
// tools/sherpa/node_modules/sherpa-onnx-node ← sherpa-onnx-node 2.0.1（与转写同一套）
// tools/tagging/model.int8.onnx ← zipformer-small int8（约 27MB）
// tools/tagging/class_labels_indices.csv ← AudioSet 标签表（与模型同仓库）
// tools/tagging/tag-cli.cjs ← 本脚本
// 模型来源：hf-mirror 上的 k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15。
//
// 用法：node tag-cli.cjs -f <wav16k> [--model <onnx>] [--labels <csv>] [--topk 6]
// 契约：成功 → stdout 只输出一行 JSON {"events":[{"name":"Cough","prob":0.61},…]}（按概率
// 降序，至多 topk 条），以 0 退出；任何失败 → 原因写 stderr 并以 1 退出（stdout 不出东西）。
// 插件只解析 stdout；本脚本的一切诊断都走 stderr。
// 配置要点（spike 已验证，勿改）：labels / topK 是 AudioTagging 配置的键，
// 塞进 model 里是配置错误；模型走 model.zipformer.model；线程 / provider 在 model 内。
'use strict';

const fs = require('node:fs');
const path = require('node:path');

function fail(msg) {
console.error(`tag-cli: ${msg}`);
process.exit(1);
}

function parseArgs(argv) {
const out = { file: '', model: '', labels: '', topk: 6};
for (let i = 0; i < argv.length; i++) {
const a = argv[i];
if (a === '-f') out.file = String(argv[++i] || '');
else if (a === '--model') out.model = String(argv[++i] || '');
else if (a === '--labels') out.labels = String(argv[++i] || '');
else if (a === '--topk') out.topk = Math.max(1, Math.min(20, Number(argv[++i]) || 6));
}
return out;
}

// sherpa-onnx-node 的候选位置：忆枢 tools 布局（<tools>/sherpa/node_modules/…）；
// 本脚本部署在 tools/tagging/ 下，tools 根即 __dirname 的父级。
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

// 极简 PCM16 wav 解析（sherpa.readWave 不可用时的兜底；插件喂进来的都是 ffmpeg 归一的标准 wav）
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
if (!args.file) fail('用法：node tag-cli.cjs -f <wav16k> [--model <onnx>] [--labels <csv>] [--topk 6]');
const model = args.model || path.join(__dirname, 'model.int8.onnx');
const labels = args.labels || path.join(__dirname, 'class_labels_indices.csv');
if (!fs.existsSync(args.file)) fail(`输入不存在：${args.file}`);
if (!fs.existsSync(model)) fail(`标注模型不存在：${model}`);
if (!fs.existsSync(labels)) fail(`标签表不存在：${labels}`);

const sherpa = loadSherpa();
let wave;
try {
wave = typeof sherpa.readWave === 'function'? sherpa.readWave(args.file): readWaveFallback(args.file);
} catch (e) { fail(`读 wav 失败（${args.file}）：${e && e.message? e.message: e}`);}
if (!wave ||!wave.samples ||!wave.samples.length) fail('wav 无样本');

let events;
try {
const tagger = new sherpa.AudioTagging({
model: { zipformer: { model}, numThreads: 2, provider: 'cpu', debug: 0},
labels,
topK: args.topk,
});
const stream = tagger.createStream();
stream.acceptWaveform({ samples: wave.samples, sampleRate: wave.sampleRate});
events = tagger.compute(stream);
} catch (e) { fail(`AudioTagging 推理失败：${e && e.message? e.message: e}`);}

const list = (Array.isArray(events)? events: []).map((e) => ({
name: String((e && (e.name?? e.label)) || ''),
prob: Number(e && (e.prob?? e.probability?? e.score)),
})).filter((e) => e.name && Number.isFinite(e.prob));
list.sort((a, b) => b.prob - a.prob);
const top = list.slice(0, args.topk).map((e) => ({ name: e.name, prob: Math.round(e.prob * 10000) / 10000}));
process.stdout.write(JSON.stringify({ events: top}) + '\n');
}

main();
