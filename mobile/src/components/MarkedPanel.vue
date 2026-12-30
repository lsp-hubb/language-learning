<script setup>
import { activeTab, markedView, activeNote } from '../composables/state.js'
import { markedPanel, annotationColumns, annotClasses, annotStyle } from '../composables/readerAnnotations.js'
import { openMarkedCard } from '../composables/readerNotes.js'
</script>

<template>
      <div v-show="activeTab === 'marked'" class="marked-panel">
        <div class="marked-tabs">
          <button :class="{ active: markedView === 'annotations' }" @click="markedView = 'annotations'">
            批注（{{ markedPanel.annotationItems.length }}）
          </button>
          <button :class="{ active: markedView === 'vocab' }" @click="markedView = 'vocab'">
            重点（{{ markedPanel.markedItems.length }}）
          </button>
          <button :class="{ active: markedView === 'favorites' }" @click="markedView = 'favorites'">
            句子（{{ markedPanel.favoriteList.length }}）
          </button>
        </div>
        <div class="notes-scroll">
          <template v-if="markedView === 'annotations'">
            <div v-if="markedPanel.annotationItems.length" class="annot-columns">
              <div v-for="(col, ci) in annotationColumns" :key="ci" class="annot-column">
                <div v-for="a in col" :key="a.id" class="annot-fold">
                  <button
                    class="annot-fold-head"
                    :class="{ 'has-note': !!a.note }"
                    @click="activeNote = a.note || null"
                  >
                    <span class="annot-fold-text">
                      <span class="annot-span" :class="annotClasses([a])" :style="annotStyle([a])">{{ a.text || '' }}</span>
                    </span>
                  </button>
                </div>
              </div>
            </div>
            <div v-if="!markedPanel.annotationItems.length" class="empty">暂无批注</div>
          </template>
          <template v-else-if="markedView === 'vocab'">
            <div v-if="markedPanel.markedItems.length" class="marked-list">
              <div
                v-for="m in markedPanel.markedItems"
                :key="m.key"
                class="marked-item"
                @click="openMarkedCard(m.noteIndex)"
              >
                <span class="marked-badge">{{ m.noteIndex + 1 }}</span>
                <span class="marked-text">{{ m.vocab }}</span>
              </div>
            </div>
            <div v-else class="empty">暂无重点词汇</div>
          </template>
          <template v-else>
            <div v-for="(f, i) in markedPanel.favoriteList" :key="'f' + i" class="note-card">
              <div class="note-en">{{ f.english }}</div>
              <div v-if="f.chinese" class="note-zh">{{ f.chinese }}</div>
            </div>
            <div v-if="!markedPanel.favoriteList.length" class="empty">暂无收藏句子</div>
          </template>
        </div>
      </div>
</template>
