<script setup>
import { activeTab, redOverlayEl, redOverlayWidth, redOverlayHeight } from '../composables/state.js'
import { renderedRedLines, RED_WAVY_BG, RED_WAVY_COLOR } from '../composables/redOverlay.js'
</script>

<template>
        <svg
          v-show="activeTab === 'body'"
          ref="redOverlayEl"
          class="redline-overlay"
          :width="redOverlayWidth"
          :height="redOverlayHeight"
          xmlns="http://www.w3.org/2000/svg"
        >
          <g v-for="item in renderedRedLines" :key="item.key">
            <rect
              :x="item.bgX"
              :y="item.bgY"
              :width="item.bgW"
              :height="item.bgH"
              :fill="RED_WAVY_BG"
              pointer-events="none"
            />
            <path
              :d="item.d"
              fill="none"
              :stroke="RED_WAVY_COLOR"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              pointer-events="none"
            />
          </g>
        </svg>
</template>
