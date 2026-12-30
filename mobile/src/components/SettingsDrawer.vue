<script setup>
import { showSettings, fontSize, fontKey, FONT_OPTIONS, subtitleEnabled, uploadBusy } from '../composables/state.js'
import { requestUploadScan } from '../composables/upload.js'
</script>

<template>
      <div v-if="showSettings" class="note-modal settings-modal" @click.self="showSettings = false">
        <div class="note-modal-card settings-card">
          <div class="note-modal-title">本机设置</div>
          <div class="setting-row">
            <span>正文字号</span>
            <div class="font-ctrl">
              <button @click="fontSize = Math.max(12, fontSize - 1)">－</button>
              <span>{{ fontSize }}</span>
              <button @click="fontSize = Math.min(28, fontSize + 1)">＋</button>
            </div>
          </div>
          <div class="setting-row">
            <span>正文字体</span>
            <select v-model="fontKey" class="font-select">
              <option v-for="f in FONT_OPTIONS" :key="f.key" :value="f.key">{{ f.label }}</option>
            </select>
          </div>
          <div class="setting-row">
            <span>双语字幕</span>
            <button class="toggle-btn" :class="{ on: subtitleEnabled }" @click="subtitleEnabled = !subtitleEnabled">
              {{ subtitleEnabled ? '开' : '关' }}
            </button>
          </div>
          <p class="setting-tip">这些偏好仅保存在本机，不随同步包覆盖。</p>
          <button class="primary-btn upload-scan-btn" :disabled="uploadBusy" @click="showSettings = false; requestUploadScan()">
            <svg class="icon" viewBox="0 0 1024 1024"><use href="#mobile-scan-frame" /><path d="M512 704V320M352 464l160-160 160 160" fill="none" stroke="#575B66" stroke-width="72" stroke-linecap="round" stroke-linejoin="round"/></svg> 回传收藏与重点到电脑
          </button>
          <button class="primary-btn" @click="showSettings = false">完成</button>
        </div>
      </div>
</template>
