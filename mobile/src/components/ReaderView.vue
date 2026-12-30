<script setup>
import { playingPara, subtitleEnabled, subtitleText, toastMsg } from '../composables/state.js'
import ReaderTopbar from './ReaderTopbar.vue'
import ReaderBody from './ReaderBody.vue'
import MarkedPanel from './MarkedPanel.vue'
import PlayerBar from './PlayerBar.vue'
import SubtitleBar from './SubtitleBar.vue'
import BottomNav from './BottomNav.vue'
import LookupTool from './LookupTool.vue'
import NoteModal from './NoteModal.vue'
import NoteSheet from './NoteSheet.vue'
import LookupCard from './LookupCard.vue'
import FolderDrawer from './FolderDrawer.vue'
import AudioStatusPanel from './AudioStatusPanel.vue'
import SettingsDrawer from './SettingsDrawer.vue'
</script>

<template>
  <ReaderTopbar />
  <ReaderBody />
  <MarkedPanel />
  <PlayerBar v-if="playingPara >= 0" />
  <SubtitleBar v-if="playingPara >= 0 && subtitleEnabled && (subtitleText.english || subtitleText.chinese)" />
  <BottomNav />
  <LookupTool />
  <NoteModal />
  <NoteSheet />
  <LookupCard />
  <FolderDrawer />
  <AudioStatusPanel />
  <SettingsDrawer />
  <div v-if="toastMsg" class="ui-toast">{{ toastMsg }}</div>
</template>
