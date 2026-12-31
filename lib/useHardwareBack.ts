/**
 * useHardwareBack.ts — Android の「戻る」（ボタン・画面端のスワイプ）を受けるフック
 * ------------------------------------------------------------------
 * 画面の切り替えは App.tsx の state で行っていて、React Navigation のような履歴が無い。
 * 何も受けないと、どの画面で「戻る」を押してもアプリが閉じてしまう（2026-12-31）。
 *
 * ・handler が false を返したら「ここでは何もしない」。先に登録した側（親の画面）へ渡る
 * ・あとから表示した画面が先に呼ばれる（BackHandler の決まり）。順番が入れ替わらない
 *   よう、登録はマウント時の1回だけにして、中身は ref で最新のものを呼ぶ
 * ・Modal が出ている間は呼ばれない（Modal の onRequestClose が受ける）
 * ・iOS では呼ばれない
 */

import { useEffect, useRef } from 'react';
import { BackHandler } from 'react-native';

export function useHardwareBack(handler: () => boolean | void): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => ref.current() !== false);
    return () => sub.remove();
  }, []);
}
