<script setup>
import { activeMarkedNoteIndex, noteSheetEl } from '../composables/state.js'
import { englishSegs, annotStyle } from '../composables/readerAnnotations.js'
import {
  activeMarkedNote, markedNoteCards, isNoteFavorited, toggleNoteFavorite,
  onNoteSheetTouchStart, onNoteSheetTouchEnd, onNoteSheetTouchCancel, onNoteEnClick,
  onNoteSheetAnnotClick, isMarked, onVocabItemTap,
} from '../composables/readerNotes.js'
</script>

<template>
      <div v-if="activeMarkedNote" class="sheet-modal" @click.self="activeMarkedNoteIndex = -1">
        <div
          ref="noteSheetEl"
          class="sheet-card"
          @touchstart.passive="onNoteSheetTouchStart"
          @touchend.passive="onNoteSheetTouchEnd"
          @touchcancel.passive="onNoteSheetTouchCancel"
        >
          <div class="note-sheet-bar">
            <span>左右滑动切换笔记卡片</span>
            <div class="note-sheet-bar-right">
              <button
                type="button"
                class="note-fav-btn"
                :class="{ active: isNoteFavorited(activeMarkedNoteIndex) }"
                :title="isNoteFavorited(activeMarkedNoteIndex) ? '取消收藏' : '收藏该句'"
                @touchstart.stop
                @touchend.stop
                @click.stop="toggleNoteFavorite"
              >{{ isNoteFavorited(activeMarkedNoteIndex) ? '★' : '☆' }}</button>
              <span>{{ activeMarkedNoteIndex + 1 }} / {{ markedNoteCards.length }}</span>
            </div>
          </div>
          <div class="note-en" @click.capture="onNoteEnClick" @contextmenu.prevent>
            <template v-for="seg in englishSegs(activeMarkedNote.english)" :key="seg.key">
              <span
                v-if="seg.anns.length || seg.red"
                class="annot-span"
                :class="{
                  'red-line': seg.red,
                  'annot-highlight': seg.types.includes('highlight'),
                  'annot-underline': seg.types.includes('underline'),
                }"
                :style="annotStyle(seg.anns, seg.red)"
                @click="onNoteSheetAnnotClick(seg.note)"
              >{{ seg.text }}</span>
              <span v-else>{{ seg.text }}</span>
            </template>
          </div>
          <div class="note-zh">{{ activeMarkedNote.chinese }}</div>
          <div v-if="activeMarkedNote.vocabItems.length" class="vocab-list">
            <span
              v-for="(v, vi) in activeMarkedNote.vocabItems"
              :key="vi"
              class="vocab-item"
              :class="{ marked: isMarked(activeMarkedNoteIndex, v) }"
              title="双击标记 / 取消重点"
              @click="onVocabItemTap(activeMarkedNoteIndex, v)"
            >{{ v }}</span>
          </div>
        </div>
      </div>
</template>
