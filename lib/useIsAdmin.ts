/**
 * useIsAdmin.ts — ログイン中の人が運営者かどうか
 * ------------------------------------------------------------------
 * 運営用の画面（設定の「背景レイヤー調整」「ボタン位置調整」）を出すかの判断に使う。
 * 次のどちらかが付いていれば運営者とみなす。確かめ終わるまでと、読めないときは false。
 *   ・認証のカスタムクレーム admin == true（firestore.rules.proposed の isAdmin と同じ）
 *   ・users/{uid} の admin == true（管理画面が付ける印）
 *
 * ※ これは画面に出すかどうかだけ。書き込みを断るのは Firestore のルールの役目
 *   （users/{uid} は本人も書けるので、この判断を守りの代わりにしない）。
 */

import { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from './firebase';
import { useAuthUser } from './useAuthUser';

export function useIsAdmin(): boolean {
  const user = useAuthUser();
  // どの利用者について確かめた結果かも持つ（切り替わった直後に前の人の結果を使わない）
  const [adminUid, setAdminUid] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    const found = () => {
      if (alive) setAdminUid(user.uid);
    };
    user.getIdTokenResult().then((r) => r.claims.admin === true && found()).catch(() => {});
    getDoc(doc(db, 'users', user.uid)).then((d) => d.data()?.admin === true && found()).catch(() => {});
    return () => {
      alive = false;
    };
  }, [user]);

  return !!user && adminUid === user.uid;
}
