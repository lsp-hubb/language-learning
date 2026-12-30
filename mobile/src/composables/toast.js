import { toastMsg } from './state.js'

let toastTimer = null

export function showToast(msg, ms = 2600) {
  toastMsg.value = msg
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastMsg.value = '' }, ms)
}

export function clearToastTimer() {
  clearTimeout(toastTimer)
  toastTimer = 0
}
