<script setup>
import {
  showWordCard, wordQuery, wordInputRef, wordLoading, wordSuggestions, wordResult,
} from '../composables/state.js'
import {
  wordHasMainDef, wordVisiblePrototypes, doWordLookup, onWordInput, closeWordCard,
  pickWordSuggestion, playWordPronunciation,
} from '../composables/wordCard.js'
import { isLongQuery } from '../lookup.js'
</script>

<template>
      <div v-if="showWordCard" class="sheet-modal word-sheet-modal" @click.self="closeWordCard">
        <div class="sheet-card word-sheet">
          <div class="word-sheet-head">
            <input
              ref="wordInputRef"
              v-model="wordQuery"
              class="word-sheet-input"
              placeholder="输入要查的单词..."
              spellcheck="false"
              @input="onWordInput"
              @keydown.enter.prevent="doWordLookup()"
            />
            <button class="word-sheet-go" :disabled="wordLoading || !wordQuery.trim()" title="查词" @click="doWordLookup()">
              <svg class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="6648" width="200" height="200"><path d="M446.112323 177.545051c137.567677 0.219798 252.612525 104.59798 266.162424 241.493333 13.562828 136.895354-78.778182 261.818182-213.617777 289.008485-134.852525 27.203232-268.386263-52.156768-308.945455-183.608889s25.018182-272.252121 151.738182-325.779394A267.235556 267.235556 0 0 1 446.112323 177.545051m0-62.060607c-182.794343 0-330.989899 148.195556-330.989899 330.989899s148.195556 330.989899 330.989899 330.989899 330.989899-148.195556 330.989899-330.989899-148.195556-330.989899-330.989899-330.989899z m431.321212 793.341415a30.849293 30.849293 0 0 1-21.94101-9.102223l-157.220202-157.220202c-11.752727-12.179394-11.584646-31.534545 0.37495-43.50707 11.972525-11.972525 31.327677-12.140606 43.494141-0.37495l157.220202 157.220202a31.036768 31.036768 0 0 1 6.723232 33.810101 31.004444 31.004444 0 0 1-28.651313 19.174142z m0 0" p-id="6649"></path></svg>
            </button>
            <button class="word-sheet-close" @click="closeWordCard">✕</button>
          </div>

          <!-- 联想词：点选即查该词 -->
          <div v-if="wordSuggestions.length" class="word-suggest">
            <div
              v-for="(s, si) in wordSuggestions"
              :key="si"
              class="word-suggest-item"
              @click="pickWordSuggestion(s.entry)"
            >
              <span class="word-suggest-entry">{{ s.entry }}</span>
              <span class="word-suggest-explain">{{ s.explain }}</span>
            </div>
          </div>

          <!-- 联想词出现时收起下方释义，避免与联想列表互相干扰 -->
          <template v-if="!wordSuggestions.length">
            <div v-if="wordLoading" class="word-sheet-state">查询中...</div>
            <div v-else-if="wordResult.error" class="word-sheet-state word-sheet-error">
              <span>{{ wordResult.error }}</span>
              <button class="word-sheet-retry" @click="doWordLookup()">重试</button>
            </div>
            <div v-else-if="wordResult.word" class="word-sheet-body">
              <div v-if="!isLongQuery(wordQuery) && wordHasMainDef" class="word-entry">
                <div class="word-entry-word">{{ wordResult.word }}</div>
                <div v-if="wordResult.phonetic_uk || wordResult.phonetic_us" class="word-phonetic">
                  <span class="phone"><span v-if="wordResult.phonetic_uk" class="phone-hit" @click.stop="playWordPronunciation(wordResult.word, 'uk')">英 {{ wordResult.phonetic_uk }}</span></span>
                  <span class="phone"><span v-if="wordResult.phonetic_us" class="phone-hit" @click.stop="playWordPronunciation(wordResult.word, 'us')">美 {{ wordResult.phonetic_us }}</span></span>
                </div>
                <div v-if="wordResult.definitions?.length" class="word-defs">
                  <div v-for="(d, di) in wordResult.definitions" :key="di" class="word-def">
                    <span class="word-def-pos">{{ d.part_of_speech }}</span>
                    <span class="word-def-text">{{ d.translation }}</span>
                  </div>
                </div>
                <div v-else-if="wordResult.translation" class="word-translation">{{ wordResult.translation }}</div>
              </div>
              <div v-else-if="wordResult.translation" class="word-translation">{{ wordResult.translation }}</div>

              <div v-if="wordVisiblePrototypes.length" class="word-proto-section">
                <div class="word-proto-heading">原型词补充</div>
                <div v-for="(p, pi) in wordVisiblePrototypes" :key="pi" class="word-proto-item">
                  <div class="word-proto-word">{{ p.word }}</div>
                  <div v-if="p.phonetic_uk || p.phonetic_us" class="word-phonetic">
                    <span class="phone"><span v-if="p.phonetic_uk" class="phone-hit" @click.stop="playWordPronunciation(p.word, 'uk')">英 {{ p.phonetic_uk }}</span></span>
                    <span class="phone"><span v-if="p.phonetic_us" class="phone-hit" @click.stop="playWordPronunciation(p.word, 'us')">美 {{ p.phonetic_us }}</span></span>
                  </div>
                  <div v-if="p.definitions?.length" class="word-defs">
                    <div v-for="(d, di) in p.definitions" :key="di" class="word-def">
                      <span class="word-def-pos">{{ d.part_of_speech }}</span>
                      <span class="word-def-text">{{ d.translation }}</span>
                    </div>
                  </div>
                  <div v-else-if="p.translation" class="word-translation">{{ p.translation }}</div>
                </div>
              </div>
            </div>
          </template>
        </div>
      </div>
</template>
