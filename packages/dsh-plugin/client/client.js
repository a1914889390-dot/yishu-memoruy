// 忆枢 · DSH 插件网页半边（client half）：在 DSH 界面的输入框 dock 区放一个「🧠 忆枢」入口，
// 点击打开忆枢面板（宿主半边回退服务 http://127.0.0.1:18768/yishu/）。
// 形态遵循 DSH 官方 decoration 模板：window.__ModuleLoader__.load 注册懒工厂，
// 工厂返回 { inject: ['slots'], apply }，在 apply 里经 ctx.slots 注入槽位。
// 工厂本身不做任何副作用；注册失败只影响入口不出现，宿主半边不受影响。
window.__ModuleLoader__.load({
  id: 'yishu-memory',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const PANEL_URL = 'http://127.0.0.1:18768/yishu/';
    function YishuEntry() {
      return h('button', {
        type: 'button',
        title: '打开忆枢记忆面板',
        'aria-label': '打开忆枢记忆面板',
        onClick: () => { try { window.open(PANEL_URL, '_blank'); } catch (e) { /* 打开失败不影响宿主 */ } },
        style: {
          display: 'inline-flex', alignItems: 'center', gap: '6px',
          padding: '4px 10px', margin: '2px',
          borderRadius: '999px', border: '1px solid rgba(127,127,127,0.35)',
          background: 'transparent', color: 'inherit',
          fontSize: '12px', lineHeight: '18px', cursor: 'pointer',
        },
      }, '🧠 忆枢');
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        try {
          if (!ctx || !ctx.slots || typeof ctx.slots.inject !== 'function') return;
          ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
            name: 'conversation.composer.dock', id: 'yishu-memory-entry', order: 5,
          }, YishuEntry));
        } catch (e) { /* 入口注册失败不影响宿主 */ }
      },
    };
  },
});
