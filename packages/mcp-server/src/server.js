#!/usr/bin/env node
// 忆枢 MCP 服务（stdio）：把记忆本体的七项能力暴露为 MCP 工具，任何 MCP 客户端可用，
// DSH 用其自带 mcp-client 桥接即可（MCP 先行路线：记忆独立于框架，换框架不丢）。
// 零第三方依赖：手写最小 JSON-RPC 2.0 / MCP 握手（initialize / tools/list / tools/call / ping）。
// 环境变量：YISHU_DATA_DIR（数据目录）、YISHU_CONFIG（config.yaml 路径）。
// 工具定义与 handler 不在本文件：单一来源在 core/src/tools.js（P1 #12 / A40
// 收口），DSH 插件原生面共用同一份——本文件只剩 JSON-RPC 通道与面级身份缺省
// （MCP 面 = 外部摄入：origin 缺省 'external'、context 无缺省，与收口前同口径）。
import { createInterface } from 'node:readline';
import { MemoryCore } from '../../core/src/index.js';
import { MEMORY_TOOLS, createMemoryToolHandler } from '../../core/src/tools.js';

const DATA_DIR = process.env.YISHU_DATA_DIR || './data';
const CONFIG = process.env.YISHU_CONFIG || undefined;
const core = new MemoryCore({ dataDir: DATA_DIR, configPath: CONFIG });

// 配置跨进程生效（P1 #10 / A16）：面板改参写 config.yaml 后，本进程每 30 秒对
// 一次 mtime，变了就热重载、不必等 MCP 重启。失败（文件被改坏）保留旧配置，
// 报错只写 stderr——stdout 是 JSON-RPC 通道，一个字都不能多。
if (typeof core.reloadConfigIfChanged === 'function') {
  const cfgWatch = setInterval(() => {
    try {
      const r = core.reloadConfigIfChanged();
      if (r && r.changed) console.error('[yishu-mcp] 配置已热重载（config.yaml 变更，A16）');
      else if (r && r.error) console.error(`[yishu-mcp] 配置热重载失败，保留旧配置：${r.error}`);
    } catch { /* 轮询失败不扰服务 */ }
  }, 30000);
  if (typeof cfgWatch.unref === 'function') cfgWatch.unref();
}

const TOOLS = MEMORY_TOOLS;
const callTool = createMemoryToolHandler(core, { dataDir: DATA_DIR });

// ---- 写工具分级开关（P1 #11 / A34 评估落地） ----
// A34 原案：MCP 通道 7 工具无鉴权（stdio 本地信任是 MCP 通行模型），钉住的
// 是它与 A8 的组合面——外部客户端跑一次 drive tick 就能把意图送进交付
// 队列。评估结论（本批定案）：
// ① 组合面已由 A8 在交付口堵死（器官只收 disposition=auto_ok，tick 本身
//    不再能把 awaiting_owner 意图送出门）；
// ② 本地令牌不做：DSH 的 mcp-client 桥没有已验证的凭据注入路径，且令牌
//    若明文存在同机配置里，对「能读数据目录的本地进程」不构成真实屏障——
//    stdio 本地信任模型维持，等 MCP 出现远程传输形态时再议令牌；
// ③ 落地只读/写分级开关：环境变量 YISHU_MCP_READONLY=1（或 true）时本面
//    降为只读——写类调用一律拒绝并在 stderr 留痕，读类照常。缺省未设 =
//    全量（与收口前行为零差异，DSH 桥生产用法不受影响）。
// 写类判定按 (工具, action) 粒度（与 tools.js handler 的分发同口径）：
// memory_write 全写；person 的 upsert/affinity、persona 的 signal、
// consolidate 的 apply 与 light、drive 的 state 以外、learn 的 queue/
// query_text 以外均为写；未知工具按写处理（fail-closed）。recall 的读取
// 审计是 core 内部记账，不算对外写。
const READONLY = ['1', 'true'].includes(String(process.env.YISHU_MCP_READONLY || '').toLowerCase());
function isWriteCall(name, a = {}) {
  switch (name) {
    case 'memory_write': return true;
    case 'memory_recall': return false;
    case 'memory_person': return a.action !== 'get';
    case 'memory_persona': return a.action === 'signal';
    case 'memory_consolidate': return Array.isArray(a.light) || !!a.apply;
    case 'memory_drive': return a.action !== 'state';
    case 'memory_learn': return !['queue', 'query_text'].includes(a.action);
    default: return true;
  }
}
if (READONLY) console.error('[yishu-mcp] 只读模式（YISHU_MCP_READONLY）：写类工具调用将被拒绝（A34 分级开关）');

function send(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }
function reply(id, result) { send({ jsonrpc: '2.0', id, result }); }
function replyError(id, code, message) { send({ jsonrpc: '2.0', id, error: { code, message } }); }

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const s = line.trim();
  if (!s) return;
  let msg;
  try { msg = JSON.parse(s); } catch { return; }
  const { id, method, params } = msg;
  if (id === undefined || id === null) return; // 通知：无需响应
  try {
    if (method === 'initialize') {
      reply(id, { protocolVersion: (params && params.protocolVersion) || '2025-03-26',
        capabilities: { tools: {} }, serverInfo: { name: 'yishu-memory', version: '0.1.0' } });
    } else if (method === 'ping') reply(id, {});
    else if (method === 'tools/list') reply(id, { tools: TOOLS });
    else if (method === 'tools/call') {
      const args = params.arguments || {};
      if (READONLY && isWriteCall(params.name, args)) {
        console.error(`[yishu-mcp] 只读模式拒绝写类调用：${params.name} ${args.action || ''}`.trim());
        const result = { error: `MCP 面处于只读模式（YISHU_MCP_READONLY），写类调用被拒绝：${params.name}${args.action ? `/${args.action}` : ''}。如需写入，请用全量模式启动本服务或走 DSH 原生工具面。` };
        reply(id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], isError: true });
        return;
      }
      const result = callTool(params.name, args);
      reply(id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], isError: !!(result && result.error) });
    } else replyError(id, -32601, `Method not found: ${method}`);
  } catch (err) {
    replyError(id, -32603, String((err && err.message) || err));
  }
});
