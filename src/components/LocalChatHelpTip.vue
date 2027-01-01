<script setup>
// 本地聊天使用提示：侧栏标题区「圈内问号」图标，悬停 / 聚焦显示提示文案
</script>

<template>
  <span class="lch">
    <button type="button" class="lch-btn" aria-label="使用提示" title="使用提示">
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M9.5 9.2a2.6 2.6 0 1 1 3.8 2.2c-.8.5-1.3 1.1-1.3 2.1" />
        <path d="M12 16.8h.01" />
      </svg>
    </button>
    <span class="lch-pop" role="tooltip">
      <span class="lch-line">和本地模型聊天，对话历史保存在左侧边栏（浏览器本地，刷新 / 重启后仍在）。</span>
      <span class="lch-line">
        输入与输出均支持 <strong>Markdown</strong> 与 <strong>LaTeX 数学公式</strong>：<strong>**加粗**</strong>、- 列表、<code>`行内代码`</code>、<code>```代码块```</code>、表格、<code>$...$</code> 等。
      </span>
      <span class="lch-line">输入框左下角「思考」开关可开启思考模式：先输出思考过程再回答，数学 / 逻辑题更有用，但明显更慢。</span>
      <span class="lch-line">旁边「输出」档位可切换 8K / 16K：16K 档单次回答可输出更长（普通 4096 / 思考 8192 tokens），同时能带更多前文（更吃显存、略慢）。</span>
    </span>
  </span>
</template>

<style scoped>
.lch {
  position: relative;
  display: inline-flex;
  align-items: center;
}
.lch-btn {
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: #6b7280;
  border-radius: 6px;
  cursor: pointer;
  padding: 0;
}
.lch-btn:hover,
.lch:focus-within .lch-btn {
  background: #e9edf3;
  color: #1f2937;
}
.lch-pop {
  display: none;
  position: absolute;
  top: 2px;
  left: 24px;
  z-index: 30;
  width: 264px;
  box-sizing: border-box;
  padding: 8px 10px;
  background: #fff;
  border: 1px solid #dbe2ee;
  border-radius: 10px;
  box-shadow: 0 8px 22px rgba(15, 23, 42, 0.14);
  color: #475569;
  font-size: 12px;
  line-height: 1.65;
  text-align: left;
  white-space: normal;
  user-select: text;
}
.lch:hover .lch-pop,
.lch:focus-within .lch-pop {
  display: block;
}
.lch-line {
  display: block;
  margin: 0 0 5px;
}
.lch-line:last-child {
  margin-bottom: 0;
}
.lch-pop strong {
  color: #334155;
}
.lch-pop code {
  background: #f1f5f9;
  padding: 1px 4px;
  border-radius: 4px;
  color: #b91c1c;
  font-family: Consolas, 'Courier New', monospace;
}
</style>
