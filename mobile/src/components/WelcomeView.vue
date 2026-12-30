<script setup>
import appIcon from '../assets/app-icon.png'
import { error } from '../composables/state.js'
import { requestSync } from '../composables/navigation.js'
</script>

<template>
    <div class="center-state welcome-state">
      <img class="welcome-icon" :src="appIcon" alt="语言学习" />
      <div class="welcome-title">还没有导入学习资料</div>
      <div class="welcome-desc">
        {{ error.includes('不完整') ? error : '扫描电脑端的同步二维码，把文章、批注与笔记导入到本机（勾选同步音频时含朗读音频），之后即可离线阅读。' }}
      </div>
      <button class="primary-btn welcome-btn" @click="requestSync">
        <svg class="welcome-scan-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M3 12h18" /></svg>
        扫码同步
      </button>
      <div class="welcome-tip">需与电脑连接同一 WiFi · 首次请放行 5173 端口</div>
    </div>
</template>
