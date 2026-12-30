<script setup>
import { showFolderDrawer, drawerBodyEl, readerArticle } from '../composables/state.js'
import { folderName, folderArticles, openArticle } from '../composables/navigation.js'
</script>

<template>
      <div v-if="showFolderDrawer" class="folder-drawer-overlay" @click.self="showFolderDrawer = false">
        <div class="folder-drawer">
          <div class="folder-drawer-header">
            <div class="folder-drawer-heading">
              <span v-if="folderName" class="folder-drawer-folder" :title="folderName">{{ folderName }}</span>
              <span class="folder-drawer-title">目录（{{ folderArticles.length }}）</span>
            </div>
            <button class="folder-drawer-close" title="关闭" @click="showFolderDrawer = false">✕</button>
          </div>
          <div ref="drawerBodyEl" class="folder-drawer-body">
            <div
              v-for="a in folderArticles"
              :key="a.id"
              class="folder-drawer-item"
              :class="{ active: a.id === readerArticle?.id }"
              @click="openArticle(a)"
            >
              <span class="folder-drawer-item-title">{{ a.title }}</span>
            </div>
            <div v-if="!folderArticles.length" class="empty">暂无文章</div>
          </div>
        </div>
      </div>
</template>
