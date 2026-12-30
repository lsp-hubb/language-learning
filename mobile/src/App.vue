<script setup>
import { onMounted, onUnmounted, nextTick, watch } from 'vue'
import { loadBundle } from './data.js'
import {
  view, bundle, error, loading, appEl, fontKey, numberListeningRef, ttsCancel, LAST_ARTICLE_KEY,
} from './composables/state.js'
import { bindPrefPersistence } from './composables/prefs.js'
import { disposeWordCard } from './composables/wordCard.js'
import { bindSelectionListeners, unbindSelectionListeners } from './composables/selection.js'
import { resetLookupToolPos } from './composables/lookupTool.js'
import { applyReaderScroll, disposeReaderScroll } from './composables/readerScroll.js'
import { applyFolderScroll, disposeHomeScroll } from './composables/home.js'
import { refreshRedOverlay, bindRedResizeObserver, disposeRedOverlay } from './composables/redOverlay.js'
import { disposeReaderContent } from './composables/readerNotes.js'
import { registerLowMemoryHandler, disposeAudioPlayback, onNativePlaybackTick, stopReading } from './composables/audioPlayback.js'
import { stopAudioStatusTimer } from './composables/audioDownload.js'
import { clearAudioPrefetch } from './composables/audioPrefetch.js'
import { goBack, openArticle, disposeNavigation } from './composables/navigation.js'
import { handleMobileUploadReady } from './composables/upload.js'
import { hideLookupTool } from './composables/selection.js'
import { clearToastTimer } from './composables/toast.js'
import WelcomeView from './components/WelcomeView.vue'
import HomeView from './components/HomeView.vue'
import ReaderView from './components/ReaderView.vue'
import NumberListening from './components/NumberListening.vue'

// 退出阅读页（返回键 / 首页按钮）立即停播、取消在途下载并释放本篇预热音频，列表页不再占内存
watch(view, (v) => {
  if (v !== 'reader') { stopReading(); ttsCancel.value = true; clearAudioPrefetch(); hideLookupTool() }
})

onMounted(async () => {
  window.__onMobileBack = goBack // 供 APK 原生 onBackPressed 调用，返回是否消费本次返回
  window.__onMobilePlaybackTick = onNativePlaybackTick // 供 APK 息屏续播看门狗调用
  window.__mobileUploadReady = handleMobileUploadReady // 供 APK 扫码回传后触发
  registerLowMemoryHandler()
  bindPrefPersistence()
  try {
    bundle.value = await loadBundle()
    // 对齐网页：打开软件 / 刷新页面直接回到上次阅读的文章与滚动位置
    const lastId = localStorage.getItem(LAST_ARTICLE_KEY)
    if (lastId) {
      const a = (bundle.value?.articles || []).find((x) => x.id === lastId)
      if (a) openArticle(a)
    }
  } catch (e) {
    error.value = e.message || '加载本地数据失败'
  } finally {
    loading.value = false
  }
  await nextTick()
  resetLookupToolPos() // 常驻查词按钮：已保存坐标按视口钳制，否则默认右下角
  applyReaderScroll()
  applyFolderScroll()
  refreshRedOverlay()
  bindRedResizeObserver()
  bindSelectionListeners()
})

onUnmounted(() => {
  disposeAudioPlayback()
  disposeWordCard()
  ttsCancel.value = true
  stopAudioStatusTimer()
  disposeHomeScroll()
  disposeRedOverlay()
  disposeReaderScroll()
  disposeReaderContent()
  disposeNavigation()
  unbindSelectionListeners()
  clearToastTimer()
  delete window.__onMobileBack
  delete window.__onMobilePlaybackTick
  delete window.__mobileUploadReady
  delete window.__mobileUploadCb
})
</script>

<template>
  <div ref="appEl" class="app mobile-app" :class="fontKey">
    <!-- 共用扫码方框：四角取景框不变，内部箭头区分「下载到手机 ↓」与「回传电脑 ↑」 -->
    <svg class="svg-sprite" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
      <symbol id="mobile-scan-frame" viewBox="0 0 1024 1024">
        <path d="M832.032253 928.016126 639.892491 928.016126c-17.717453 0-31.994625-14.277171-31.994625-31.994625s14.277171-31.994625 31.994625-31.994625l191.967747 0c17.717453 0 31.994625-14.277171 31.994625-31.994625l0-159.973123c0-17.717453 14.277171-31.994625 31.994625-31.994625s31.994625 14.277171 31.994625 31.994625l0 159.973123C928.016126 884.840585 884.840585 928.016126 832.032253 928.016126z" fill="#575B66" p-id="1730"></path>
        <path d="M351.94087 928.016126l-159.973123 0c-52.980346 0-95.983874-43.003528-95.983874-95.983874l0-159.973123c0-17.717453 14.277171-31.994625 31.994625-31.994625S159.973123 654.341676 159.973123 672.05913l0 159.973123c0 17.717453 14.449185 31.994625 31.994625 31.994625l159.973123 0c17.717453 0 31.994625 14.277171 31.994625 31.994625C383.935495 913.738955 369.658324 928.016126 351.94087 928.016126z" fill="#575B66" p-id="1731"></path>
        <path d="M127.978498 383.935495c-17.717453 0-31.994625-14.277171-31.994625-31.994625l0-159.973123c0-52.980346 43.003528-95.983874 95.983874-95.983874l159.973123 0c17.717453 0 31.994625 14.277171 31.994625 31.994625S369.658324 159.973123 351.94087 159.973123l-159.973123 0c-17.545439 0-31.994625 14.449185-31.994625 31.994625l0 159.973123C159.973123 369.658324 145.695952 383.935495 127.978498 383.935495z" fill="#575B66" p-id="1732"></path>
        <path d="M896.021502 383.935495c-17.717453 0-31.994625-14.277171-31.994625-31.994625l0-159.973123c0-17.545439-14.277171-31.994625-31.994625-31.994625L639.892491 159.973123c-17.717453 0-31.994625-14.277171-31.994625-31.994625s14.277171-31.994625 31.994625-31.994625l191.967747 0c52.980346 0 95.983874 43.003528 95.983874 95.983874l0 159.973123C928.016126 369.658324 913.738955 383.935495 896.021502 383.935495z" fill="#575B66" p-id="1733"></path>
      </symbol>
    </svg>
    <div v-if="loading" class="center-state">正在读取本地数据…</div>
    <WelcomeView v-else-if="error" />
    <HomeView v-else-if="view === 'home'" />
    <ReaderView v-else-if="view === 'reader'" />
    <NumberListening v-else-if="view === 'number'" ref="numberListeningRef" @back="view = 'home'" />
  </div>
</template>
