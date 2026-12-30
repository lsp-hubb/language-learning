<script setup>
import { readerScrollEl, activeTab, playingPara, fontSize, noteMode } from '../composables/state.js'
import { onReaderScroll } from '../composables/readerScroll.js'
import { paragraphs, readParagraphs, paragraphIsNumbered, segsOf, bodyAnnotStyle } from '../composables/readerAnnotations.js'
import { onSegClick } from '../composables/readerNotes.js'
import RedLineOverlay from './RedLineOverlay.vue'
</script>

<template>
      <div ref="readerScrollEl" v-show="activeTab === 'body'" class="reader-scroll" @scroll="onReaderScroll">
        <RedLineOverlay />
        <div
          v-for="(p, pIdx) in paragraphs"
          :key="pIdx"
          class="para"
          :class="{ 'para-read': readParagraphs.has(pIdx), 'para-playing': playingPara === pIdx, 'para-numbered': paragraphIsNumbered[pIdx] }"
          :style="{ fontSize: fontSize + 'px' }"
        >
          <template v-for="seg in segsOf(pIdx, p)" :key="seg.key">
            <span
              v-if="seg.anns.length || seg.red"
              class="annot-span"
              :class="{
                'red-line': seg.red,
                'annot-highlight': seg.types.includes('highlight'),
                'annot-underline': seg.types.includes('underline'),
                'reading-current': seg.reading,
                'note-hit': noteMode && seg.noteIndex >= 0,
                'favorite-bold': seg.favorite,
              }"
              :style="bodyAnnotStyle(seg.anns)"
              @click="onSegClick(seg)"
            >{{ seg.text }}</span>
            <span
              v-else-if="seg.noteIndex >= 0"
              class="note-anchor"
              :class="{ 'reading-current': seg.reading, 'note-hit': noteMode, 'favorite-bold': seg.favorite }"
              @click="onSegClick(seg)"
            >{{ seg.text }}</span>
            <span v-else :class="{ 'reading-current': seg.reading, 'favorite-bold': seg.favorite }" @click="onSegClick(seg)">{{ seg.text }}</span>
          </template>
        </div>
      </div>
</template>
