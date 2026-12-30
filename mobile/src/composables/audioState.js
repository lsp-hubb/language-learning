// 朗读播放内部可变状态（模块级单例，供播放与逐词高亮两个模块共享）
export const playbackState = {
  wordTimerId: 0,          // 逐词高亮 setInterval 句柄
  lastWordIdx: -1,         // 上次已高亮的词下标，与网页 useReadAloud.current.lastIdx 同源
  currentLocatedWords: [], // 当前段词时间戳（逐词高亮 + 逐句 seek 共用）
  currentSentences: [],    // 当前段句子起始时间（逐句跳转）
}
