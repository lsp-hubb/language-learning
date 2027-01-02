import { createApp, h } from 'vue'
import { createPinia } from 'pinia'
import ElementPlus, { ElConfigProvider } from 'element-plus'
import 'element-plus/dist/index.css'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
// 必须晚于 element-plus 的样式引入，其中对 ElMessage 的覆盖规则才能生效
import './assets/main.css'

import App from './App.vue'
import router from './router'

// 统一所有 ElMessage 的位置：左上角，垂直下移 50px（EP 默认 offset 16 → 66）。
// 走 ConfigProvider 的全局配置，调用点无需逐个传 placement/offset；
// 用 offset 而非 CSS top，保留 Element Plus 多条消息的自动堆叠。
// 仅对「未显式传 offset」的调用生效——本项目所有 ElMessage 调用均走 utils/feedback.js 的 notify()，不传 offset。
// （动画方向在 assets/base.css 里覆盖为「从左侧右滑」）
const app = createApp({
  name: 'AppRoot',
  render: () =>
    h(ElConfigProvider, { message: { placement: 'top-left', offset: 66 } }, () => h(App)),
})

app.use(createPinia())
app.use(router)
// Element Plus 浮层（ElMessage 左上角消息 / ElMessageBox 确认框 / 下拉菜单）默认 z-index 起点 2000，
// 文章页两侧常驻侧栏 .side-panel 为 z-index:9000，会把左上角消息提示等整块盖住；
// 这里把 Element Plus 全局 z-index 起点提到 10000（高于侧栏与批注/查词交互层 9997~9999）。
app.use(ElementPlus, { locale: zhCn, zIndex: 10000 })

app.mount('#app')
