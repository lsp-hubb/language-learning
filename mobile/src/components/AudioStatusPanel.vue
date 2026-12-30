<script setup>
import {
  showAudioPanel, audioStatusLoading, audioStatus, ttsDownloading,
  activeAudioIndices, ttsProgress, showAudioDetail, audioReady,
} from '../composables/state.js'
import {
  closeAudioPanel, refreshAudioStatus, readyPct, pendingPct, downloadPct,
  formatAudioSize, audioItemStatus, downloadCurrentAudio, stopCurrentAudioDownload,
} from '../composables/audioDownload.js'
</script>

<template>
      <div v-if="showAudioPanel" class="note-modal settings-modal audio-status-modal" @click.self="closeAudioPanel">
        <div class="note-modal-card settings-card audio-status-card">
          <div class="as-head">
            <span class="as-title">音频准备情况</span>
            <button class="as-icon-btn" title="重新检测" :disabled="audioStatusLoading" @click="refreshAudioStatus">↻</button>
            <button class="as-icon-btn" title="关闭" @click="closeAudioPanel">✕</button>
          </div>
          <div class="as-meta">Andrew 单音色 · 共 {{ audioStatus.total }} 段 · 已就绪 {{ audioStatus.ready }} · 未准备 {{ audioStatus.missing }}</div>
          <div class="as-bar" :class="{ downloading: ttsDownloading }">
            <span class="seg ready" :style="{ width: readyPct }"></span>
            <span class="seg pending" :style="{ width: pendingPct }"></span>
          </div>
          <div class="as-legend">
            <span><i class="dot ready"></i>已就绪 {{ audioStatus.ready }}</span>
            <span v-if="ttsDownloading"><i class="dot pending"></i>准备中 {{ activeAudioIndices.length }}</span>
            <span><i class="dot miss"></i>未准备 {{ audioStatus.missing }}</span>
            <span v-if="audioStatus.ready" class="as-size">音频 {{ formatAudioSize(audioStatus.items.reduce((s, it) => s + it.bytes, 0)) }}</span>
          </div>
          <div v-if="ttsDownloading" class="as-downloading">正在并发下载（6 路）… {{ ttsProgress.done }}/{{ ttsProgress.total }}（{{ downloadPct }}%）</div>

          <button class="as-toggle" @click="showAudioDetail = !showAudioDetail">
            {{ showAudioDetail ? '收起' : '展开' }}逐段明细
          </button>
          <div v-if="showAudioDetail" class="as-detail">
            <div v-for="p in audioStatus.items" :key="p.index" class="as-row">
              <span class="as-idx">{{ p.index + 1 }}</span>
              <span class="as-preview" :title="p.text">{{ p.preview }}</span>
              <span class="as-badge" :class="audioItemStatus(p)">{{ { ready: '就绪', pending: '准备中', miss: '未备' }[audioItemStatus(p)] }}</span>
            </div>
            <div v-if="!audioStatus.items.length" class="as-empty">本文章没有可朗读的段落</div>
          </div>

          <button v-if="!ttsDownloading" class="as-warm" :disabled="audioReady || !audioStatus.total || audioStatusLoading" @click="downloadCurrentAudio">
            {{ audioReady ? '音频已全部就绪' : '下载音频' }}
          </button>
          <button v-else class="as-warm stop" @click="stopCurrentAudioDownload">停止下载</button>
          <p class="setting-tip">仅下载 Andrew 一种音色；已缓存段落自动跳过，下载后可离线朗读。</p>
        </div>
      </div>
</template>
