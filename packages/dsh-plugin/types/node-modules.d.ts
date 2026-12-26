// DSH 面板（src/panel.ts）用到的 Node 内置模块最小声明（垫片）：只声明实际用到的面，
// 避免为一次静态检查引入 @types/node 全量依赖；真实工程可换官方类型包。
// 注意：本文件必须是纯脚本文件（无顶层 import/export），declare module 才是环境模块声明而非模块增强。
declare module 'node:http' {
  export interface IncomingMessage {
    method?: string;
    url?: string;
    headers: Record<string, string | string[] | undefined>;
    [key: string]: any;
  }
  export interface ServerResponse {
    writeHead: (code: number, headers?: Record<string, string>) => any;
    end: (data?: any) => any;
    [key: string]: any;
  }
  export interface Server {
    listen: (port: number, host: string, cb?: () => void) => any;
    unref: () => any;
    on: (event: string, fn: (...args: any[]) => void) => any;
    address: () => any;
    [key: string]: any;
  }
  export function createServer(handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>): Server;
}

declare module 'node:fs' {
  export function existsSync(path: string): boolean;
  export function appendFileSync(path: string, data: string): void;
  export function readFileSync(path: string, encoding: string): string;
  export function readFileSync(path: string): Uint8Array;
  export function writeFileSync(path: string, data: string, opts?: { mode?: number }): void;
  export function writeFileSync(path: string, data: Uint8Array): void;
  export function copyFileSync(src: string, dest: string): void;
  export function statSync(path: string): { isFile: () => boolean; size: number };
  export function chmodSync(path: string, mode: number): void;
  export function readdirSync(path: string): string[];
  export function mkdirSync(path: string, opts?: { recursive?: boolean }): string | undefined;
  export function unlinkSync(path: string): void;
  export function renameSync(oldPath: string, newPath: string): void;
}

declare module 'node:path' {
  export function join(...parts: string[]): string;
}

declare module 'node:os' {
  export function homedir(): string;
}

declare module 'node:crypto' {
  export function randomBytes(size: number): { toString(enc: string): string };
  export function timingSafeEqual(a: any, b: any): boolean;
  export function randomUUID(): string;
  export function createHash(algorithm: string): { update(data: any): { digest(enc: string): string } };
}

declare module 'node:url' {
  export function fileURLToPath(url: any): string;
}

declare module 'node:child_process' {
  export function execFile(file: string, args: string[], opts: any, cb: (err: any, stdout: string, stderr: string) => void): any;
  export function spawn(file: string, args: string[], opts: any): { unref(): void };
}
