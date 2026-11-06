// decode-silk.cjs — 忆枢 QQ 语音：SILK_V3 → WAV 解码脚本（参考实现，部署时拷到忆枢根目录 tools/silk/ 下）
//
// 背景：QQ 语音消息的真身是腾讯 SILK_V3（文件头可带 0x02 前缀 + '#!SILK_V3'），
// ffmpeg 没有 silk 解码器，插件（packages/dsh-plugin/src/qq.ts 的 QqVoiceStore）因此在转写前
// 以 `node decode-silk.cjs <in.silk> <out.wav>` 调用本脚本先解码，再经 ffmpeg 归一到 16kHz 送转写。
//
// 依赖：只有同目录 lib/ 下的 silk-wasm 产物（本脚本不自带、不下载）：
//   <本脚本同目录>/lib/index.cjs   ← silk-wasm 的 CJS 入口
//   <本脚本同目录>/lib/silk.wasm  ← silk-wasm 的 wasm 本体（index.cjs 按相对路径加载它）
// 部署后的布局即：
//   tools/silk/decode-silk.cjs
//   tools/silk/lib/index.cjs
//   tools/silk/lib/silk.wasm
//
// 用法：node decode-silk.cjs <in.silk> <out.wav> [sampleRate=24000]
//   sampleRate 是 silk 码流的采样率（QQ 语音为 24000）；产物 wav 与之为同采样率、
//   pcm_s16le 单声道。归一到 16kHz 由调用方（插件经 ffmpeg）完成，本脚本不做重采样。
// 契约：成功 → 写出 out.wav 并以 0 退出；任何失败 → stderr 写明原因并以 1 退出（不写产物）。
'use strict';

const fs = require('node:fs');
const path = require('node:path');

function fail(msg) {
  console.error(`decode-silk: ${msg}`);
  process.exit(1);
}

// 把 decode() 的返回值归一成 pcm_s16le 字节：容忍直接返回字节 / {data|buffer|pcm} 包裹两类形态；
// 若拿到的已是完整 wav（RIFF 头），原样透传（个别 silk-wasm 构建直接给 wav）。
function toPcmBytes(out) {
  let b = out;
  if (b && typeof b === 'object' && !(b instanceof Uint8Array) && !ArrayBuffer.isView(b)) {
    b = b.data || b.buffer || b.pcm || b.bytes;
  }
  if (b instanceof ArrayBuffer) b = new Uint8Array(b);
  if (ArrayBuffer.isView(b) && !(b instanceof Uint8Array)) b = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  if (!(b instanceof Uint8Array)) return null;
  return Buffer.from(b.buffer, b.byteOffset, b.byteLength);
}

function isWav(b) {
  return b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
    && b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45; // 'RIFF'....'WAVE'
}

// pcm_s16le 单声道 → 标准 44 字节头 wav
function wrapWav(pcm, sampleRate) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // fmt 块长度
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // 单声道
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byteRate = rate * blockAlign
  header.writeUInt16LE(2, 32); // blockAlign = channels * bits/8
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function main() {
  const [input, output, rateArg] = process.argv.slice(2);
  if (!input || !output) fail('用法：node decode-silk.cjs <in.silk> <out.wav> [sampleRate=24000]');
  const sampleRate = Number(rateArg) || 24000;
  if (!Number.isFinite(sampleRate) || sampleRate < 3000 || sampleRate > 384000) fail(`sampleRate 不合法：${rateArg}`);

  const libPath = path.join(__dirname, 'lib', 'index.cjs');
  let decode;
  try {
    const lib = require(libPath);
    decode = typeof lib === 'function' ? lib : (lib.decode || lib.default?.decode || lib.default);
  } catch (e) {
    fail(`silk-wasm 库加载失败（期望 ${libPath}）：${e && e.message ? e.message : e}`);
  }
  if (typeof decode !== 'function') fail(`silk-wasm 库未导出 decode 函数（${libPath}）`);

  let silkBuf;
  try { silkBuf = fs.readFileSync(input); } catch (e) { fail(`读取输入失败（${input}）：${e.message}`); }
  if (!silkBuf.length) fail(`输入为空（${input}）`);

  let raw;
  try { raw = await decode(silkBuf, sampleRate); } catch (e) { fail(`silk 解码失败：${e && e.message ? e.message : e}`); }
  const pcm = toPcmBytes(raw);
  if (!pcm || !pcm.length) fail('silk 解码无产物（decode 返回为空）');

  const outBuf = isWav(pcm) ? pcm : wrapWav(pcm, sampleRate);
  try { fs.writeFileSync(output, outBuf); } catch (e) { fail(`写出失败（${output}）：${e.message}`); }
}

main().catch((e) => fail(e && e.message ? e.message : String(e)));
