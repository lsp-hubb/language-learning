// 把按句字幕 cue 导出为常见外挂字幕格式。
// cue: { startMs, endMs, text, english?, chinese? }[]，按时间升序、互不重叠。
// text 为双语文本（英文行在前、中文行在后）；english / chinese 用于 ASS 分行着色。
// MP4 内嵌轨仍用 WebVTT（Mediabunny 只支持 webvtt），这里只影响下载的外挂字幕文件。

function pad(n, len = 2) {
  return String(n).padStart(len, '0')
}

// hh:mm:ss<sep>mmm
function hms(ms, sep) {
  const total = Math.max(0, Math.round(ms))
  const h = Math.floor(total / 3600000)
  const m = Math.floor((total % 3600000) / 60000)
  const s = Math.floor((total % 60000) / 1000)
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(total % 1000, 3)}`
}

function escapeVtt(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function buildVtt(cues) {
  const lines = ['WEBVTT', '']
  cues.forEach((c, i) => {
    lines.push(String(i + 1))
    lines.push(`${hms(c.startMs, '.')} --> ${hms(c.endMs, '.')}`)
    lines.push(escapeVtt(c.text))
    lines.push('')
  })
  return lines.join('\n')
}

function buildSrt(cues) {
  const lines = []
  cues.forEach((c, i) => {
    lines.push(String(i + 1))
    lines.push(`${hms(c.startMs, ',')} --> ${hms(c.endMs, ',')}`)
    lines.push(String(c.text == null ? '' : c.text))
    lines.push('')
  })
  return lines.join('\n')
}

// ASS 时间：h:mm:ss.cc（百分秒）
function assTime(ms) {
  const total = Math.max(0, Math.round(ms))
  const h = Math.floor(total / 3600000)
  const m = Math.floor((total % 3600000) / 60000)
  const s = Math.floor((total % 60000) / 1000)
  return `${h}:${pad(m)}:${pad(s)}.${pad(Math.floor((total % 1000) / 10))}`
}

function escapeAss(text) {
  return String(text == null ? '' : text)
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\N')
}

function buildAss(cues) {
  const lines = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 1920',
    'PlayResY: 1080',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Default,Microsoft YaHei,48,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,2,0,2,40,40,40,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ]
  cues.forEach((c) => {
    const text =
      c.english && c.chinese
        ? `${escapeAss(c.english)}\\N{\\c&H8AE6FD&}${escapeAss(c.chinese)}`
        : escapeAss(c.text)
    lines.push(`Dialogue: 0,${assTime(c.startMs)},${assTime(c.endMs)},Default,,0,0,0,,${text}`)
  })
  return lines.join('\n')
}

// LRC 只有起始时间，没有结束区间；播放器按下一行时间作为上一句的终点。
function lrcTime(ms) {
  const total = Math.max(0, Math.round(ms))
  const m = Math.floor(total / 60000)
  const s = Math.floor((total % 60000) / 1000)
  return `${pad(m)}:${pad(s)}.${pad(Math.floor((total % 1000) / 10))}`
}

function buildLrc(cues) {
  return cues
    .map((c) => `[${lrcTime(c.startMs)}]${String(c.text == null ? '' : c.text).replace(/\s*\r?\n\s*/g, ' / ')}`)
    .join('\n')
}

export const SUBTITLE_FORMATS = ['srt', 'ass', 'lrc', 'vtt']

export function buildSubtitleFile(cues, format) {
  const list = Array.isArray(cues) ? cues : []
  switch (format) {
    case 'srt':
      return buildSrt(list)
    case 'ass':
      return buildAss(list)
    case 'lrc':
      return buildLrc(list)
    case 'vtt':
      return buildVtt(list)
    default:
      throw new Error(`Unsupported subtitle format: ${format}`)
  }
}
