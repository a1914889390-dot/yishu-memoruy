// tools.js 的类型声明（仅供 dsh-plugin 的 tsc 静态检查；运行时以 tools.js 为准，
// Node 不读本文件）。工具面单一来源见 tools.js 文件头（P1 #12 / A40 收口）。
export const MEMORY_DOMAINS: string[];
export function studySessionDomain(dataDir: string | undefined | null): string | null;
export const PERSON_TIER_NOTE: string;
export function recallToolResult(hits: any): any;
export const MEMORY_TOOLS: Array<{ name: string; description: string; inputSchema: any }>;
export function createMemoryToolHandler(core: any, opts?: { dataDir?: string; defaultOrigin?: string; defaultContext?: string }): (name: string, args?: any) => any;
