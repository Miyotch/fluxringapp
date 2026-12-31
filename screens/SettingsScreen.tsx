/**
 * SettingsScreen.tsx — 設定 P5
 * ------------------------------------------------------------------
 * 確定デザイン: セクション見出しを持たない**カード型の一列リスト**。
 * 1項目 = 角丸の枠 + ラベル（字間広め）+ 右端の控えめな矢印。副文は置かない。
 *
 *   1. アカウント        （メール・パスワード・サインアウト・退会）
 *   2. 購入の復元        （買い切り作品を引き継ぐ）
 *   3. Artistのご紹介    （作家一覧 → 作家 → 楽曲一覧）
 *   4. 言語
 *   5. サポート
 *   6. 情報              （CREDITS / 利用規約 / プライバシー / 特商法 / バージョン）
 *   7. 背景レイヤー調整  （ホームの星雲・魔法陣の位置/大きさをスライダーで調整）
 *   8. ボタン位置調整    （ホームのカード/下部ボタン行・ウィッシュ作品詳細の
 *                         ★/試聴/購入するの行の縦位置をスライダーで調整）
 *   9. サインアウト
 *   ※ 7・8 は運営者にだけ出す（lib/useIsAdmin.ts。2026-12-31）
 *
 * CLAUDE.md の遷移図「アカウント / 購入の復元 → Artistのご紹介 → 言語 / サポート / 情報」
 * と同じ粒度。規約類の4点は 6.情報 の下にまとめ、退会は 1.アカウント の中に置く。
 *
 *   ※ 再生設定・通知設定・テーマ切替・EQ は置かない。
 *   ※ 通知は設定に入れず、ホーム右上のベルへ。
 *   ※ 2026-09-12: 「7. 背景レイヤー調整」は上の方針の例外として追加した
 *      （運営がホーム背景の星雲・魔法陣の位置/大きさを実機ビルド無しで
 *      調整できるようにする、という明示の依頼による）。
 *   ※ 2026-09-19: 「8. ボタン位置調整」も同じ例外として追加した
 *      （ホームのカード/購入ボタン行・ウィッシュの購入ボタンの縦位置を
 *      実機ビルド無しで調整できるようにする、という明示の依頼による）。
 *      2026-09-21: ウィッシュ側の対象を一覧タイルの「購入する」ボタンから
 *      作品詳細の★/試聴/購入するの行へ差し替えた（一覧の並びが崩れて
 *      見えるとの指摘のため）。
 */

import React from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  StyleSheet,
  StatusBar,
  useWindowDimensions,
} from 'react-native';
import { COLOR, SPACE, RADIUS } from '../constants/design-tokens';
import { useT } from '../lib/i18n';
import { useTopInset } from '../lib/safeArea';
import { useIsAdmin } from '../lib/useIsAdmin';
import { CR, CreditsBackdrop } from '../components/CreditsBackdrop';

export type SettingsKey =
  | 'introduction'
  | 'account'
  | 'restore'
  | 'artist'
  | 'language'
  | 'support'
  | 'info'
  | 'thanks'
  | 'terms'
  | 'privacy'
  | 'tokushoho'
  | 'backgroundLayers'
  | 'layoutAdjust';

type Props = {
  onSelect: (key: SettingsKey) => void;
  onSignOut: () => void;
};

type Row = { key: SettingsKey | 'signout'; label: string };

export const SettingsScreen: React.FC<Props> = ({ onSelect, onSignOut }) => {
  const t = useT();
  const scrollTop = useTopInset(12); // 従来 56px（=44+12）
  const { width: screenW, height: screenH } = useWindowDimensions();
  // 運営用の2項目は運営者にだけ出す（保存すると全員のアプリに効くため）
  const isAdmin = useIsAdmin();

  const rows: Row[] = [
    { key: 'account', label: t('settings.account') },
    { key: 'restore', label: t('settings.restore') },
    { key: 'artist', label: t('settings.artist') },
    { key: 'language', label: t('settings.language') },
    { key: 'introduction', label: t('settings.introduction') },
    { key: 'support', label: t('settings.support') },
    // CREDITS は「情報」の下ではなく、利用規約・プライバシーと同じ扱いで第1階層に置く
    { key: 'thanks', label: t('settings.thanks') },
    { key: 'info', label: t('settings.info') },
    ...(isAdmin
      ? ([
          { key: 'backgroundLayers', label: t('settings.backgroundLayers') },
          { key: 'layoutAdjust', label: t('settings.layoutAdjust') },
        ] satisfies Row[])
      : []),
    { key: 'signout', label: t('settings.signout') },
  ];

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor={CR.deepest} />
      <CreditsBackdrop w={screenW} h={screenH} />

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingTop: scrollTop }]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.h1}>{t('settings.title')}</Text>

        <View style={styles.list}>
          {rows.map((row) =>
            row.key === 'signout' ? (
              <Pressable
                key={row.key}
                style={({ pressed }) => [styles.card, styles.signout, pressed && styles.cardPressed]}
                onPress={onSignOut}
                accessibilityRole="button"
              >
                <Text style={[styles.cardLabel, styles.signoutLabel]}>{row.label}</Text>
              </Pressable>
            ) : (
              <Pressable
                key={row.key}
                style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
                onPress={() => onSelect(row.key as SettingsKey)}
                accessibilityRole="button"
              >
                <Text style={styles.cardLabel}>{row.label}</Text>
                <Text style={styles.chevron}>›</Text>
              </Pressable>
            ),
          )}
        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: CR.deepest },
  scroll: {
    // 既定値。実機では SafeArea の top を加味して JSX 側で上書き
    paddingTop: 56,
    paddingHorizontal: SPACE.lg,
    paddingBottom: 48,
  },
  // 和文＝明朝（OS標準）/ letterSpacing = fontSize×0.02
  h1: { color: COLOR.textPrimary, fontSize: 18, letterSpacing: 0.36, marginBottom: SPACE.lg },

  // カード型の一列リスト。区切り線ではなく、角丸の枠と余白で1項目ずつ独立させる
  list: { gap: 12 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 17,
    paddingHorizontal: SPACE.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLOR.border,
    backgroundColor: 'rgba(34,36,69,0.30)',
  },
  cardPressed: { opacity: 0.7 },
  cardLabel: { color: COLOR.textPrimary, fontSize: 14, letterSpacing: 0.28 },
  chevron: { color: COLOR.textSecondary, fontSize: 16 },
  signout: { marginTop: 12, justifyContent: 'center' },
  signoutLabel: { color: COLOR.textSecondary },
});

export default SettingsScreen;
