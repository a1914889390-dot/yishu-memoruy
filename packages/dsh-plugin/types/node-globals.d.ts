// 本地最小 Node 全局声明（垫片）：只声明插件用到的 process.env，
// 避免为一次静态检查引入 @types/node 全量依赖；真实工程可换官方类型包。
export {};

declare global {
  const process: {
    env: Record<string, string | undefined>;
    platform: string;
    pid: number;
  };
  const Buffer: {
    from(data: any, enc?: string): { toString(enc: string): string };
  };
}

