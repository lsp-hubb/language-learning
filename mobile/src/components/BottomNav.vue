<script setup>
import { activeTab, noteMode } from '../composables/state.js'
import { toggleNoteMode } from '../composables/readerNotes.js'
</script>

<template>
      <nav class="bottom-nav">
        <button :class="{ active: activeTab === 'body' }" @click="activeTab = 'body'">正文</button>
        <button
          class="note-mode-btn"
          :class="{ active: noteMode }"
          :title="noteMode ? '关闭：点句子不再弹笔记卡片' : '开启：点正文句子弹出对应笔记卡片'"
          @click="toggleNoteMode"
        >笔记<span class="toggle-btn" :class="{ on: noteMode }"></span></button>
        <button :class="{ active: activeTab === 'marked' }" @click="activeTab = 'marked'">收藏</button>
      </nav>
</template>
