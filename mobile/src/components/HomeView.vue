<script setup>
import { view, searchQuery, homeListEl, uploadBusy } from '../composables/state.js'
import {
  folders, articles, favoriteIds, breadcrumbs, cleanQuery, searchResults,
  articleWordCount, onHomeListScroll,
} from '../composables/home.js'
import { openFolder, openArticle, requestSync } from '../composables/navigation.js'
import { requestUploadScan } from '../composables/upload.js'
import { normalizeQuotes } from '../data.js'
</script>

<template>
      <header class="topbar">
        <span class="brand">📚 语言学习</span>
        <button class="icon-btn number-entry-btn" title="数字听力训练" @click="view = 'number'">🔢</button>
        <button class="icon-btn scan-btn" title="扫码同步" @click="requestSync">
          <svg class="icon" viewBox="0 0 1024 1024"><use href="#mobile-scan-frame" /><path d="M512 320v384M352 560l160 160 160-160" fill="none" stroke="#575B66" stroke-width="72" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button class="icon-btn upload-btn" title="扫码回传收藏与重点到电脑" :disabled="uploadBusy" @click="requestUploadScan"><svg class="icon" viewBox="0 0 1024 1024"><use href="#mobile-scan-frame" /><path d="M512 704V320M352 464l160-160 160 160" fill="none" stroke="#575B66" stroke-width="72" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      </header>

      <div class="search-wrap">
        <input v-model="searchQuery" class="search-input" placeholder="全库查找文章（标题 / 正文）" />
        <button v-if="searchQuery" class="clear-btn" @click="searchQuery = ''">✕</button>
      </div>

      <div v-if="cleanQuery" class="list">
        <div class="section-title">找到 {{ searchResults.length }} 篇</div>
        <div v-for="a in searchResults" :key="a.id" class="search-result" @click="openArticle(a)">
          <div class="search-result-title">
            <span class="search-result-name">{{ a.title }}</span>
            <span v-if="a.matchInTitle" class="search-tag">标题</span>
          </div>
          <div v-if="a.snippetParts.length" class="search-result-snippet">
            <span v-for="(part, pi) in a.snippetParts" :key="pi" :class="{ 'search-hit': part.hit }">{{ part.text }}</span>
          </div>
          <div class="article-sub">
            {{ articleWordCount(a.content) }} 词
            <span v-if="favoriteIds.has(a.id)" class="fav-tag">⭐ 已收藏</span>
          </div>
        </div>
      </div>

      <div v-else ref="homeListEl" class="list" @scroll="onHomeListScroll">
        <div class="breadcrumb">
          <span @click="openFolder('root')">根目录</span>
          <template v-for="(b, i) in breadcrumbs" :key="b.id">
            <span class="sep">›</span>
            <span :class="{ cur: i === breadcrumbs.length - 1 }" @click="openFolder(b.id)">{{ b.name }}</span>
          </template>
        </div>

        <div v-if="folders.length" class="folder-grid">
          <div v-for="f in folders" :key="f.id" class="folder-item" @click="openFolder(f.id)">
            <span class="folder-icon">📁</span>
            <span class="folder-name">{{ f.name }}</span>
          </div>
        </div>

        <div v-for="a in articles" :key="a.id" class="article-item" @click="openArticle(a)">
          <div class="article-title">{{ normalizeQuotes(a.title) }}</div>
          <div class="article-sub">
            {{ articleWordCount(a.content) }} 词
            <span v-if="favoriteIds.has(a.id)" class="fav-tag">⭐ 已收藏</span>
          </div>
        </div>
        <div v-if="!folders.length && !articles.length" class="empty">此文件夹为空</div>
      </div>
</template>
