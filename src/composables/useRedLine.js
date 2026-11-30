import { ref } from 'vue'

export function useRedLine() {
  const drawMode = ref(true) // 红线标记层永久开启：不再提供关闭入口
  const drawColor = ref('#f08200')

  return { drawMode, drawColor }
}
