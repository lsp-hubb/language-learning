<script setup>
import { activeNote } from '../composables/state.js'
</script>

<template>
      <div v-if="activeNote" class="note-modal" @click="activeNote = null">
        <div class="note-modal-card annot-modal-card" @click.stop>
          <div class="note-modal-body">{{ activeNote }}</div>
        </div>
      </div>
</template>
