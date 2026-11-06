// Cordis / DSH 插件 API 的本地最小类型垫片。
// 用途：在拿不到 @deepseek-ai/cordis 官方类型包时，让本插件能通过 tsc 静态检查。
// 只声明本插件实际用到的面；真实 API 以 DSH 当前版本（v0.2.x）文档为准。
// 插件代码对每个钩子都做特性检测 + try/catch，垫片与真实 API 的差异不会导致运行时崩溃。
declare module '@deepseek-ai/cordis' {
  export interface ToolDefinition {
    name: string;
    description?: string;
    parameters?: unknown;
    inputSchema?: unknown;
    execute?: (args: any) => unknown;
    [key: string]: unknown;
  }

  export interface LoggerLike {
    info?: (...args: any[]) => void;
    warn?: (...args: any[]) => void;
    error?: (...args: any[]) => void;
    [key: string]: unknown;
  }

  export interface Context {
    tools?: {
      register?: (def: ToolDefinition) => unknown;
      [key: string]: unknown;
    };
    // 系统提示扩展点：不同版本形态可能不同（provide/register/add/数组），插件运行时逐一探测
    systemPrompt?: unknown;
    jobs?: {
      schedule?: (cron: string, fn: () => void) => unknown;
      start?: (...args: any[]) => unknown;
      [key: string]: unknown;
    };
    logger?: LoggerLike;
    on?: (event: string, listener: (payload: any) => void) => unknown;
    setTimeout?: (fn: () => void, ms: number) => unknown;
    setInterval?: (fn: () => void, ms: number) => unknown;
    [key: string]: any;
  }
}
