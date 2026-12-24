import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.dirname(root)

// 手机端 H5 独立构建：产物输出到 APK 的 assets/mobile/ 下，资源用相对路径以免依赖绝对 origin。
export default defineConfig({
  root,
  base: './',
  plugins: [vue()],
  resolve: {
    alias: {
      '@shared': path.join(projectRoot, 'src/utils'),
      '@server': path.join(projectRoot, 'server'),
    },
  },
  build: {
    outDir: path.join(root, 'dist'),
    emptyOutDir: true,
    assetsDir: 'assets',
  },
})
