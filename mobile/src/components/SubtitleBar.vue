<script setup>
import { playingPara, subtitleEnabled, subtitleText } from '../composables/state.js'
</script>

<template>
      <div v-if="playingPara >= 0 && subtitleEnabled && (subtitleText.english || subtitleText.chinese)" class="subtitle">
        <div class="sub-en">{{ subtitleText.english }}</div>
        <div v-if="subtitleText.chinese" class="sub-zh">{{ subtitleText.chinese }}</div>
      </div>
</template>
