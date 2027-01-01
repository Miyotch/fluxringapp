/**
 * ArtistScreen.tsx — 作家一覧と、プロフィール・楽曲をまとめた作家ページ
 * ------------------------------------------------------------------
 *   設定 →「Artistのご紹介」→ 作家一覧 → 作家ページ。
 *   作家ページはプロフィールの下に、その作家の楽曲を直接表示する。
 *   楽曲は固有ID（リンクの座標）を持ち、タップでストーリー画面（P2.1）へ。
 *   セクション名は「Creator」。
 *
 * 1ファイル内で stage を切替（list / profile）。
 */

import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  StatusBar,
  useWindowDimensions,
} from 'react-native';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { ArtworkCard } from '../components/ArtworkCard';
import { COLOR, SPACE, RADIUS } from '../constants/design-tokens';
import { CR, CreditsBackdrop } from '../components/CreditsBackdrop';
import { SubHeader } from './SettingsDetailScreens';
import { groupBySeries, type Series } from '../lib/useSeries';
import { UiText } from '../components/text/UiText';

// SNSリンク1件（artists.snsLinks[].typeId を sns_type コレクションで解決したもの）
export type ArtistSnsLink = {
  id: string;       // typeId（Reactのkey用）
  name: string;     // sns_type.name（例: 'X' / 'Instagram' / 'Note'）
  iconUrl: string;  // sns_type.iconUrl
  url: string;      // artists.snsLinks[].url（タップで開く先）
};

export type Artist = {
  id: string;
  name: string;
  nameEn: string;
  role: string;          // 例: '作曲・音響'
  bio: string;           // 来歴・哲学
  portraitUrl?: string;  // artists.portraitUrl。未設定なら従来どおりの色つき円
  sns?: ArtistSnsLink[]; // artists.snsLinks。未設定/空なら非表示
};

export type ArtistTrack = {
  id: string;
  title: string;
  artworkUrl: string;
  owned: boolean;        // 所有=明 / 未所有=シルエット
  glowColor?: string;
  glowColor2?: string;
  seriesId?: string;
};

export type OpenStoryFn = (trackId: string, artistId: string) => void;

type Stage = 'list' | 'profile';

type Props = {
  artists: Artist[];
  tracksByArtist: Record<string, ArtistTrack[]>;
  onBackToSettings: () => void;
  onOpenStory: OpenStoryFn;
  /**
   * 指定すると①作家一覧を飛ばして、その作家の②プロフィールから開始する
   * （カード裏面の作家名タップなど、作家一覧を経由しない遷移用）。
   * artists がまだ届いていない（Firestore 取得中）ときは、届き次第この
   * useEffect で改めて解決する。
   */
  focusArtistId?: string | null;
  /** シリーズ（アルバム）。楽曲一覧をシリーズごとに分けて、ジャケットと説明を見出しに出す */
  series?: Series[];
};

export const ArtistScreen: React.FC<Props> = ({
  artists,
  tracksByArtist,
  series = [],
  onBackToSettings,
  onOpenStory,
  focusArtistId,
}) => {
  const { width: screenW, height: screenH } = useWindowDimensions();
  const [stage, setStage] = useState<Stage>(focusArtistId ? 'profile' : 'list');
  const [selected, setSelected] = useState<Artist | null>(
    () => (focusArtistId ? artists.find((a) => a.id === focusArtistId) ?? null : null),
  );
  // focusArtistId 指定時、初回マウント時点では artists（Firestore 購読）が
  // まだ空のことがある。届いたら改めて解決する。
  useEffect(() => {
    if (!focusArtistId || selected) return;
    const found = artists.find((a) => a.id === focusArtistId);
    if (found) {
      setSelected(found);
      setStage('profile');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artists, focusArtistId]);
  const colW = (screenW - SPACE.lg * 2 - SPACE.md) / 2;

  // ── ① 作家一覧 ──
  if (stage === 'list') {
    return (
      <View style={styles.root}>
        <StatusBar barStyle="light-content" backgroundColor={CR.deepest} />
        <CreditsBackdrop w={screenW} h={screenH} />
        <SubHeader title="作家一覧" onBack={onBackToSettings} />
        <ScrollView contentContainerStyle={styles.listBody} showsVerticalScrollIndicator={false}>
          {artists.map((a) => (
            <Pressable
              key={a.id}
              style={styles.artistRow}
              onPress={() => {
                setSelected(a);
                setStage('profile');
              }}
            >
              <View style={styles.avatarSm}>
                {a.portraitUrl && (
                  <Image source={{ uri: a.portraitUrl }} style={styles.avatarSmImg} />
                )}
              </View>
              <View style={styles.artistRowText}>
                <UiText kind="body" style={styles.artistRowName}>{a.name}</UiText>
                <UiText kind="sub">
                  <Text>{a.nameEn}</Text>
                  <Text> ／ {a.role}</Text>
                </UiText>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    );
  }

  // ── ② 作家ページ内の楽曲一覧（所有=明 / 未所有=シルエット） ──
  const tracks = selected ? tracksByArtist[selected.id] ?? [] : [];
  // シリーズごとに分ける（2026-09-30）。シリーズに入っていない曲は最後にまとめる。
  // この作家の曲が1つもシリーズに入っていなければ、従来どおり見出し無しの一覧。
  const { groups, rest } = groupBySeries(tracks, series);

  const renderCard = (t: ArtistTrack, index: number) => (
    // カードは段階的にふわっと浮き出る
    <Animated.View
      key={t.id}
      entering={FadeInUp.duration(420).delay((index % 8) * 55)}
      style={[styles.gridCell, { width: colW, opacity: t.owned ? 1 : 0.4 }]}
    >
      <Pressable onPress={() => selected && onOpenStory(t.id, selected.id)}>
        {/* オーラ余白(PAD)を吸収して画像とテキストの中心を揃える */}
        <View style={{ width: colW, height: colW * 1.5, alignItems: 'center', justifyContent: 'center' }}>
          <ArtworkCard
            width={colW}
            imageUri={t.artworkUrl}
            glow={t.glowColor}
            glow2={t.glowColor2}
            inset={5}
            subdued
          />
        </View>
        {/* 未購入でも曲名は出す（2026-09-25 代表指示。以前は「？？？」だった）。
            所有していないことはカード自体の暗さ（opacity 0.4）とシルエットで示す */}
        <UiText kind="songTitleList" style={styles.gridTitle} numberOfLines={1}>
          {t.title}
        </UiText>
      </Pressable>
    </Animated.View>
  );

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor={CR.deepest} />
      <CreditsBackdrop w={screenW} h={screenH} />
      <SubHeader title="作家" onBack={() => focusArtistId ? onBackToSettings() : setStage('list')} />
      <ScrollView contentContainerStyle={styles.pageBody} showsVerticalScrollIndicator={false}>
        {selected && (
          <View style={styles.profileBody}>
            <View style={styles.avatarLg}>
              {selected.portraitUrl && (
                <Image source={{ uri: selected.portraitUrl }} style={styles.avatarLgImg} />
              )}
            </View>
            <UiText kind="screenTitle" style={styles.profileName}>{selected.name}</UiText>
            <UiText kind="meta" style={styles.profileNameEn}>{selected.nameEn.toUpperCase()}</UiText>
            {selected.sns && selected.sns.length > 0 && (
              <View style={styles.snsRow}>
                {selected.sns.map((link) => (
                  <Pressable
                    key={link.id}
                    style={({ pressed }) => [styles.snsBtn, pressed && { opacity: 0.7 }]}
                    onPress={() => Linking.openURL(link.url).catch(() => {})}
                    accessibilityRole="link"
                    accessibilityLabel={link.name}
                  >
                    <Image source={{ uri: link.iconUrl }} style={styles.snsIcon} resizeMode="contain" />
                  </Pressable>
                ))}
              </View>
            )}
            <UiText kind="body" style={styles.profileBio}>{selected.bio}</UiText>
          </View>
        )}
        {selected && (
          <View style={styles.tracksGrid}>
            <UiText kind="sectionTitle" style={styles.tracksHeading} accessibilityRole="header">楽曲一覧</UiText>
            {tracks.length === 0 && <UiText kind="sub">楽曲はまだありません</UiText>}
            {groups.map(({ series: s, tracks: list }) => (
              <View key={s.id} style={styles.seriesBlock}>
                <View style={styles.seriesHead}>
                  <View style={styles.seriesText}>
                    <UiText kind="meta">SERIES</UiText>
                    <UiText kind="sectionTitle" numberOfLines={2}>{s.name}</UiText>
                    <UiText kind="sub">{list.length} 曲</UiText>
                  </View>
                </View>
                {s.description && <UiText kind="sub" style={styles.seriesDesc}>{s.description}</UiText>}
                <View style={styles.gridRow}>{list.map(renderCard)}</View>
              </View>
            ))}
            {rest.length > 0 && (
              <View style={groups.length > 0 ? styles.seriesBlock : undefined}>
                {groups.length > 0 && <UiText kind="sub" style={styles.restLabel}>その他の作品</UiText>}
                <View style={styles.gridRow}>{rest.map(renderCard)}</View>
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLOR.bg },
  // ヘッダーは共通の SubHeader（SettingsDetailScreens）に統一
  chevron: { color: COLOR.textSecondary, fontSize: 18 },

  // list
  listBody: { paddingHorizontal: SPACE.lg, paddingBottom: 40 },
  artistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.md,
    paddingVertical: SPACE.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLOR.border,
  },
  avatarSm: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.full,
    backgroundColor: COLOR.layer,
    borderWidth: 1,
    borderColor: COLOR.border,
    overflow: 'hidden',
  },
  avatarSmImg: { width: '100%', height: '100%' },
  artistRowText: { flex: 1, gap: 3 },
  artistRowName: {
  },
  // nameEn（欧文）＋役職（和文）が同じ行に混在するため、TextをネストしてfontFamilyを分ける

  // profile
  profileBody: { paddingHorizontal: SPACE.xl, paddingBottom: 48, alignItems: 'center' },
  avatarLg: {
    width: 120,
    height: 120,
    borderRadius: RADIUS.full,
    backgroundColor: 'rgba(124,98,214,0.30)',
    borderWidth: 1,
    borderColor: COLOR.border,
    marginVertical: SPACE.lg,
    overflow: 'hidden',
  },
  avatarLgImg: { width: '100%', height: '100%' },
  // SNS（プロフィール名の下・来歴の上。MediaScreenのSNS常設バーと同じ見た目に揃える）
  snsRow: { flexDirection: 'row', justifyContent: 'center', gap: SPACE.md, marginTop: SPACE.md },
  snsBtn: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    borderColor: COLOR.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(34,36,69,0.30)',
  },
  snsIcon: { width: 26, height: 26 },
  profileName: {
  },
  // 欧文の大文字表記（selected.nameEn.toUpperCase()）
  profileNameEn: { marginTop: 4 },
  profileBio: {
    marginTop: SPACE.lg,
    textAlign: 'left',
  },
  // tracks
  pageBody: { paddingBottom: 40 },
  tracksGrid: { paddingHorizontal: SPACE.lg },
  tracksHeading: { marginBottom: SPACE.lg },
  gridRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.md },
  gridCell: { marginBottom: SPACE.md },
  gridTitle: { marginTop: SPACE.sm },

  // シリーズ（アルバム）の見出し：名称＋曲数、その下に説明（アイコン／ジャケットは廃止）
  seriesBlock: { marginBottom: SPACE.xl },
  seriesHead: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, marginBottom: SPACE.md },
  seriesText: { flex: 1, gap: 4 },
  seriesDesc: {
    marginBottom: SPACE.md,
  },
  restLabel: { marginBottom: SPACE.md },
});

export default ArtistScreen;
