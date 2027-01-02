/**
 * audio.ts — 音声再生の共通設定（expo-audio）
 * ------------------------------------------------------------------
 * expo-audio のオーディオモードを設定する。
 *   ・サイレントスイッチON時も再生（音楽アプリの前提）
 *   ・バックグラウンド再生を許可（DESIGN.md: バックグラウンド再生対応）
 *
 * 実際の再生は各画面で useAudioPlayer / useAudioPlayerStatus を使う。
 * app.json 側で iOS の UIBackgroundModes:["audio"] を有効化しておくこと。
 */

import { setAudioModeAsync } from 'expo-audio'

let configured = false

/** 曲を鳴らすときの設定 */
const MUSIC_MODE = {
  playsInSilentMode: true,
  shouldPlayInBackground: true,
  interruptionMode: 'doNotMix',
  shouldRouteThroughEarpiece: false,
} as const

/** アプリ起動時に一度だけ呼ぶ（App.tsx の useEffect）。 */
export async function configureAudioMode(): Promise<void> {
  if (configured) return
  configured = true
  try {
    await setAudioModeAsync(MUSIC_MODE)
  } catch {
    // モード設定に失敗しても再生自体は継続を優先（クラッシュさせない）
    configured = false
  }
}

/**
 * 曲を鳴らすときの設定へ戻す。オンボーディングの音は「消音に従う・ほかの音と混ぜる」で
 * 鳴らしていて、部品は元へ戻さないので、終わったら必ず呼ぶ。
 */
export async function restoreAudioMode(): Promise<void> {
  try {
    await setAudioModeAsync(MUSIC_MODE)
  } catch {
    // 戻せなくても画面は先へ進める
  }
}

/** 秒 → "m:ss" */
export function formatTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}
