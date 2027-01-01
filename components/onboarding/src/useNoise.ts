// 波のように満ち引きするホワイトノイズ（expo-audio）。
// アプリで別の再生ライブラリを使っている場合は、この1ファイルだけを、同じ形（NoiseControl）で書き換えてください。
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { useMemo, useRef } from 'react';
import { NOISE } from './config';

export type NoiseControl = {
  /** 鳴らし始める（何度呼んでも、二重には鳴らない） */
  start: () => void;
  /** 音量を、指定の秒数で変える */
  fadeTo: (volume: number, seconds: number) => void;
  /** 毎コマ呼ぶ。音量の変化を進める */
  tick: (dt: number) => void;
  /** 音の今の位置（秒）。鳴っていない時は null */
  position: () => number | null;
  /** すぐ止めて、片づける */
  stop: () => void;
};

export function useNoise(): NoiseControl {
  const player = useRef<AudioPlayer | null>(null);
  const v = useRef({ now: 0, to: 0, rate: 0, sent: -1 });
  const turn = useRef(0); // 止めるたびに進める。準備の間に止まったら、鳴らさない
  const waiting = useRef(false);
  return useMemo<NoiseControl>(
    () => ({
      start() {
        if (player.current || waiting.current) return;
        const mine = turn.current;
        waiting.current = true;
        // 設定が済んでから鳴らす。本体の消音（iPhone のスイッチ、Android のサイレント・バイブ）に従い、ほかのアプリの音楽を止めない。
        // 曲を再生する時は、アプリ側の再生の設定に必ず戻してください（「はじめに」の5章「音」）。
        setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers', shouldPlayInBackground: false })
          .then(() => {
            if (mine !== turn.current) return;
            waiting.current = false;
            const p = createAudioPlayer(NOISE.file);
            player.current = p;
            p.loop = true;
            p.volume = 0;
            p.play();
          })
          .catch((e) => {
            // 設定できない時は鳴らさない（消音や、ほかのアプリの音楽を無視しないため）。画面はそのまま進む
            if (mine === turn.current) waiting.current = false;
            console.warn('[Onboarding] audio', e);
          });
      },
      fadeTo(to, seconds) {
        const s = v.current;
        s.to = to;
        s.rate = Math.abs(to - s.now) / Math.max(0.02, seconds);
      },
      tick(dt) {
        const s = v.current;
        const p = player.current;
        if (!p) return;
        const step = s.rate * dt;
        s.now = Math.abs(s.to - s.now) <= step ? s.to : s.now + Math.sign(s.to - s.now) * step;
        if (Math.abs(s.now - s.sent) > 0.004 || (s.now === s.to && s.sent !== s.now)) {
          p.volume = s.now;
          s.sent = s.now;
        }
      },
      position() {
        const p = player.current;
        return p && p.playing ? p.currentTime : null;
      },
      stop() {
        turn.current += 1;
        waiting.current = false;
        player.current?.remove();
        player.current = null;
        v.current = { now: 0, to: 0, rate: 0, sent: -1 };
      },
    }),
    [],
  );
}
