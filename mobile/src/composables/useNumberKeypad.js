import { computed } from 'vue'
import { formatThousands } from '@shared/numberListening.js'

// 手机端自定义输入键盘（不从系统键盘输入）：字母按 QWERTY 三行排列
const KEYPAD_LETTER_ROWS = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM']

export function formatInputThousands(raw) {
  const s = String(raw ?? '')
  const trailingComma = /,\s*$/.test(s) ? ',' : ''
  const digits = s.replace(/\D/g, '')
  if (!digits && !trailingComma) return ''
  return formatThousands(digits) + trailingComma
}

export function useNumberKeypad({ current, fieldInputs, preloading, answeredCorrect }) {
  const keypadKind = computed(() => current.value?.fields?.[0]?.format || 'digits')
  const keypadRows = computed(() => {
    const fmt = keypadKind.value
    if (fmt === 'letters') return [...KEYPAD_LETTER_ROWS.map((r) => r.split('')), ['⌫']]
    return [
      ['1', '2', '3'],
      ['4', '5', '6'],
      ['7', '8', '9'],
      fmt === 'int' ? ['+000', '0', '⌫'] : ['清', '0', '⌫'],
    ]
  })
  function setIntField(raw) {
    fieldInputs.value[0] = formatInputThousands(raw)
  }
  function pressKey(key) {
    if (preloading.value || !current.value || answeredCorrect.value) return
    const fmt = keypadKind.value
    const cur = String(fieldInputs.value[0] ?? '')
    if (key === '⌫') {
      const next = cur.slice(0, -1)
      if (fmt === 'int') setIntField(next)
      else fieldInputs.value[0] = next
      return
    }
    if (key === '清') {
      fieldInputs.value[0] = ''
      return
    }
    if (fmt === 'int') {
      if (key === '+000') setIntField(cur + '000')
      else if (/^\d$/.test(key)) setIntField(cur + key)
      return
    }
    if (fmt === 'letters') {
      fieldInputs.value[0] = cur + key.toUpperCase()
      return
    }
    if (/^\d$/.test(key)) fieldInputs.value[0] = cur + key
  }
  return { keypadKind, keypadRows, pressKey, setIntField }
}
