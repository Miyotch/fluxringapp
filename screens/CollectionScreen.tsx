/**
 * CollectionScreen.tsx — コレクション P3（v98_FIX トンマナ確定値）
 * ------------------------------------------------------------------
 * 数値は FR_engineering_handoff_v98_FIX の確定台帳（spec_inventory /
 * tonmana_usage_map）に一致させている。**変更禁止値**を含む:
 *   ・グリッド: 3列 / aspect 2:3 / 角丸10px / row-gap 18px / column-gap 10px
 *   ・スクロール容器: padding 24px 22px 78px ＋ 上端フェード 22px
 *   ・タイル金属フレーム: inset -1.6px / 角丸 11.6px（内側10+1.6の同心値。
 *     11px 固定は角光の原因＝v97事故）
 *   ・空スロット: rgba(255,255,255,.03) ＋ 1px dashed rgba(96,206,224,.14)
 *   ・番号: 空=中央 11px 字間.2em rgba(148,152,190,.6) /
 *           所有=上6px rgba(236,238,247,.75) shadow opacity.65
 *   ・タブ: 11px 字間.14em / OFF #9498BE・ON #ECEEF7＋下線1.5px #60CEE0
 *   ・ウィッシュ: 2列 / 角丸13.9px / gap12 / 空=白.04＋破線シアン.18＋「＋」24px
 *
 * タイルは DOM/画像のみ（WebGL不使用）＝原本と同じ。3D拡大は再生画面が担う。
 * マイコレは 21枠の常設グリッド（未購入も枠を先出し）。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Image,
  Pressable,
  FlatList,
  Modal,
  SectionList,
  StyleSheet,
  StatusBar,
  PanResponder,
  ScrollView,
  TextInput,
  useWindowDimensions,
} from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  FadeInUp,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { CardGL, CARD_ASPECT, CARD_BACK_SCALE_MAX } from '../components/CardGL';
import { homeCardWidth } from '../constants/design-tokens';
import Svg, { Defs, LinearGradient as SvgLinear, Stop, Rect } from 'react-native-svg';
import { CR } from '../components/CreditsBackdrop';
import { PlaylistBackdrop, PLAYLIST_BACKGROUND } from '../components/PlaylistBackdrop';
import { movePlaylistTrack } from '../lib/playlistOrder';
import { PurchaseModal } from '../components/PurchaseModal';
import { StarIcon } from '../components/icons';
import type { CardOrigin, CardOriginItem } from '../components/CardAfterimage';
import { useT } from '../lib/i18n';
import { useTopInset } from '../lib/safeArea';
import { useHardwareBack } from '../lib/useHardwareBack';
import { useAudioPlayer } from 'expo-audio';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { previewUrl as r2PreviewUrl } from '../lib/r2';
import { useLayoutAdjustConfig } from '../lib/layoutAdjust';
import { NUM_FONT, JP_SERIF_FONT } from '../constants/fonts';
import type { PurchaseController } from '../lib/usePurchaseFlow';
import type { PlaylistsController } from '../lib/usePlaylists';
import { MyPlaylists, ALL_OWNED, type PlaylistItem } from '../components/MyPlaylists';
import { PlaylistMenu, WISHLIST_KEY, DOWNLOADS_KEY } from '../components/PlaylistMenu';
import { useDownloads } from '../lib/downloads';
import { PlaylistEditor, type EditorTrack } from '../components/PlaylistEditor';
import { TrackActionSheet, type TrackActionTarget } from '../components/TrackActionSheet';
import { showToast } from '../lib/toast';
import { OrbitBuyButton } from '../components/OrbitBuyButton';
import { FavBead, BEAD_HIT } from '../components/FavBead';
import { EqBars } from '../components/EqBars';
import { usePlaybackOptional } from '../lib/playback';
import { NIGHT } from '../components/CreditsBackdrop';

export type CollectionItem = {
  id: string;
  title: string;
  artworkUrl: string;
  owned: boolean;
  audioKey?: string;         // R2 音源キー（再生画面へ）
  priceLabel?: string;       // ウィッシュ用
  /** 購入時点の価格（円）。purchase_history への記録用。未設定は標準単価扱い。 */
  priceJpy?: number;
  serialNo?: string;         // 'No. 003'。ウィッシュリストとマイコレを同じ番号軸で読ませる
  subtitle?: string;         // 情景の言葉（作品詳細の1行）
  /** 試聴URL。null/未設定なら audioKey から R2 の固定名で組む。どちらも無ければ試聴なし */
  previewUrl?: string | null;
  glowColor?: string;
  glowColor2?: string;
  /** カード裏面の刻印。作品詳細の 3D カード（CardGL）でホーム・再生画面と同じ裏面を出す */
  back?: {
    serial?: string;
    story?: string;
    materials?: string[];
    tuning?: string;
    frequencies?: string[];
    artist?: string;
    useCases?: string[];
    series?: string;
  };
};

// タブ。2026-09-24 にコレクションを「プレイリスト」に改め、並びを
// マイプレイリスト / すべて / ウィッシュリスト にした（聴く場所として、
// 自分のプレイリストを先頭に置く）。参照 fr_v98_wish.html の col-tabs は
// すべて / 所有 / ウィッシュリスト の順だった。
// 2026-10-13 所有カード / プレイリスト ▾ / すべて の 3 つへ。
//   ・mine … 所有カードの縦リスト
//   ・pl   … 自分のプレイリストの縦リスト。タブを押すとプルダウンで切り替え・新規・編集・削除
//   ・wish … ウィッシュリスト。タブには出さず、プルダウンの中の 1 つとして選ぶ
//            （表示中は「プレイリスト」のタブが灯る）
//   ・all  … 連作の板（従来どおり）
//   ・dl   … 端末に保存した曲（2026-10-14）。これもプルダウンの中の 1 つ
type Segment = 'all' | 'mine' | 'pl' | 'wish' | 'dl';
const SEGMENTS: Segment[] = ['pl', 'mine', 'all'];
/** タブの並びの中での位置（ウィッシュリストはプレイリストのタブの中） */
const tabOf = (s: Segment): Segment => (s === 'wish' || s === 'dl' ? 'pl' : s);

type Props = {
  owned: CollectionItem[];
  wishlist: CollectionItem[];
  /**
   * 所有曲タップ → 再生画面。
   * origin はタップされたタイルの画面絶対座標（フライトイン演出の起点）。
   * afterimages はタップ時点でコレクション画面に見えていた所有済みタイル
   * すべての座標＋アートワーク（残像を残す全箇所）。
   */
  onOpenTrack: (id: string, origin?: CardOrigin, afterimages?: CardOriginItem[]) => void;
  /** 購入が**成立した**ときだけ呼ばれる（キャンセル・失敗では呼ばない） */
  onBuy: (item: CollectionItem) => void;
  onDiscover: () => void;                // 「作品と出会う」→ ディスカバー
  /** ウィッシュリストから外す（タイル右上の★）。未指定なら★を出さない */
  onRemoveWish?: (trackId: string) => void;
  /**
   * 連作の全作品（通し番号順）。「すべて」の板をこの並びで描く。
   * 未指定なら所有＋ウィッシュから組み立てる（部品デモ用のフォールバック）。
   */
  allWorks?: CollectionItem[];
  /** ★のトグル（作品詳細から）。未指定なら詳細に★を出さない */
  onToggleWish?: (trackId: string) => void;
  /** ★が付いている trackId。未指定なら wishlist 配列から判定する */
  wishlistIds?: Set<string>;
  /** 購入フロー。未指定なら購入ボタンは押しても何も起きない */
  purchase?: PurchaseController;
  /**
   * マイプレイリスト（スロット 2 以降）。App.tsx の usePlaylists が正。
   * 未指定なら、マイプレイリストのページは従来の 21 枠の格子のまま。
   */
  playlists?: PlaylistsController;
  /**
   * マイプレイリストから流す。startId あり＝カードを押した（その曲から流して再生画面へ）、
   * なし＝「このプレイリストを再生」（先頭から流す・画面は移らない）
   */
  onPlayList?: (trackIds: string[], startId?: string, source?: string) => void;
  /** リストの行を押した／編集シートで曲を押した → その並びをその曲から流す（画面は移らない） */
  onPlayFrom?: (trackIds: string[], startId: string, source?: string) => void;
  /** リストの行のカードのアイコン → カードを眺める画面（再生は変えない）。origin は押した札の位置 */
  onViewCard?: (trackIds: string[], id: string, source?: string, origin?: CardOrigin) => void;
  /** リストの行を長押し → プレイリストに追加のシート（App が持つ） */
  onAddToPlaylist?: (track: { id: string; title: string }) => void;
};

// マイコレ／ウィッシュリストの並び順。両者とも props（owned/wishlist）の順は
// discoverTracks の取得順（Firestore publishedAt 降順＝新着順）をそのまま
// 引き継いでいるだけで、通し番号（serialNo）順ではない。マイコレは「前詰め」
// （所有分を隙間なく先頭から並べる）が確定仕様なので、詰める前に serialNo の
// 昇順へ並べ替える。serialNo が無い項目は末尾へ回す（相対順は維持＝安定ソート）。
const serialDigits = (item: CollectionItem): number => {
  const digits = item.serialNo?.replace(/[^0-9]/g, '');
  const n = digits ? Number(digits) : NaN;
  return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY;
};
const bySerialAsc = (a: CollectionItem, b: CollectionItem) => serialDigits(a) - serialDigits(b);

// View.measureInWindow はコールバック形式なので、複数タイルを Promise.all で
// まとめて測れるよう薄くラップする。
const measureView = (node: View) =>
  new Promise<CardOrigin>((resolve) => {
    node.measureInWindow((x, y, width, height) => resolve({ x, y, width, height }));
  });

// ── 確定値（v98_FIX） ──
const COLS = 3;                 // .deck-grid grid-template-columns: repeat(3,1fr)
const ROWS = 7;
const TOTAL_SLOTS = COLS * ROWS; // 21枠
const ROW_GAP = 18;             // row-gap:18px
const COL_GAP = 10;             // column-gap:10px
const PAD_X = 22;               // padding 左右
const PAD_TOP = 24;             // padding 上
const PAD_BOTTOM = 78;          // padding 下（フッター潜り）
// 作品詳細でカードの下に並ぶ塊の高さ。styles の workInfo〜workShelf の内訳と揃える
//   カードとの間 20 ＋ 番号 16 ＋ 6 ＋ 曲名 28 ＋ 20 ＋ ボタン 40 ＋ 12 ＋ 一行 16
const WORK_INFO_GAP = 20;
const WORK_INFO_H = WORK_INFO_GAP + 16 + 6 + 28 + 20 + 40 + 12 + 16;
const TILE_RADIUS = 10;         // .deck-slot border-radius
const FRAME_INSET = 1.6;        // .deck-card::before inset:-1.6px
const FRAME_RADIUS = 11.6;      // 10 + 1.6 の同心値（固定11pxは禁止）
const FADE_H = 22;              // 上端フェード 22px
const WISH_COLS = 2;
const WISH_GAP = 12;
const WISH_RADIUS = 13.9;

// ── タブの横スワイプ切替（実機調整ポイント） ──
// 中身は縦スクロールの FlatList なので、「明確に横」のときだけ引き取る。
const SWIPE_CLAIM_PX = 12;    // これだけ横に動いたら判定を始める
const SWIPE_H_RATIO = 1.4;    // |dx| がこの倍率で |dy| を上回ること（縦スクロールを奪わない）
const SWIPE_COMMIT_PX = 48;   // 切替を確定する移動量
const SWIPE_COMMIT_VX = 0.35; // 速いフリックはこの速度で確定（移動量が短くても切替）

const C = {
  text: '#ECEEF7',
  sub: '#9498BE',
  cyan: '#60CEE0',
  slotNum: 'rgba(148,152,190,0.6)',
  filledNum: 'rgba(236,238,247,0.75)',
  emptyBg: 'rgba(255,255,255,0.03)',
  emptyBorder: 'rgba(96,206,224,0.14)',
  imgRing: 'rgba(150,165,210,0.14)',
  tabBorder: 'rgba(96,206,224,0.15)',
  wishEmptyBg: 'rgba(255,255,255,0.04)',
  wishEmptyBorder: 'rgba(96,206,224,0.18)',
  wishPlus: 'rgba(96,206,224,0.2)',
  wishBtnBorder: 'rgba(96,206,224,0.38)',
  back: '#AEB4D6',
} as const;

// soon … まだ作品が存在しない席。番号を出すと「その番号の作品はもうある」と
//        読めてしまうので、実体のある作品数より先は Coming Soon に置き換える。
type MineSlot = { key: string; item: CollectionItem | null; no: string };

// 「すべて」のシリーズの塊（2026-10-19）。行は 3 枚ずつ
type AllRow = { key: string; cells: CollectionItem[] };
type AllSection = { key: string; name: string; owned: number; total: number; open: boolean; data: AllRow[] };
/** シリーズの無い曲をまとめる塊の鍵 */
const NO_SERIES = '__none';
/** 「すべて」のシリーズの並び（新しい順／名前順／所有が多い順）。選んだ並びは端末に覚える */
type SeriesSort = 'new' | 'name' | 'owned';
const SERIES_SORTS: SeriesSort[] = ['new', 'name', 'owned'];
const SERIES_SORT_KEY = 'fr.collection.seriesSort.v1';

// 曲を選ぶ画面には深い紺色と控えめな静止した星だけを使う。

// 上端フェード（原本の mask-image:linear-gradient(transparent 0, #000 22px) 相当）
// 色は背景（PLAYLIST_BACKGROUND）に合わせる。以前の #0a0a1c は
// 背景より暗く、止まっているとタブの下に暗い帯が見えた（2026-09-25）
const TopFade: React.FC<{ w: number }> = ({ w }) => (
  <Svg style={styles.topFade} width={w} height={FADE_H} pointerEvents="none">
    <Defs>
      <SvgLinear id="fade" x1="0" y1="0" x2="0" y2="1">
        <Stop offset="0" stopColor={PLAYLIST_BACKGROUND} stopOpacity={1} />
        <Stop offset="1" stopColor={PLAYLIST_BACKGROUND} stopOpacity={0} />
      </SvgLinear>
    </Defs>
    <Rect x="0" y="0" width={w} height={FADE_H} fill="url(#fade)" />
  </Svg>
);

// 金属フレーム付きのタイル（.deck-card::before の同心フレーム）
const MetalTile: React.FC<{ uri: string; w: number; h: number }> = ({ uri, w, h }) => (
  <View style={{ width: w, height: h }}>
    {/* 金属フレーム: inset -1.6px・角丸11.6px・160deg グラデ */}
    <Svg
      style={{ position: 'absolute', left: -FRAME_INSET, top: -FRAME_INSET }}
      width={w + FRAME_INSET * 2}
      height={h + FRAME_INSET * 2}
      pointerEvents="none"
    >
      <Defs>
        {/* 160deg ≒ 左上→右下寄りの斜め */}
        <SvgLinear id="metal" x1="0.18" y1="0" x2="0.82" y2="1">
          <Stop offset="0" stopColor="#E7EAEF" />
          <Stop offset="0.46" stopColor="#ABB1BB" />
          <Stop offset="1" stopColor="#D0D5DC" />
        </SvgLinear>
      </Defs>
      <Rect
        x="0"
        y="0"
        width={w + FRAME_INSET * 2}
        height={h + FRAME_INSET * 2}
        rx={FRAME_RADIUS}
        ry={FRAME_RADIUS}
        fill="url(#metal)"
      />
    </Svg>
    <Image
      source={{ uri }}
      style={{
        width: w,
        height: h,
        borderRadius: TILE_RADIUS,
        borderWidth: 1,
        borderColor: C.imgRing,
      }}
      resizeMode="cover"
    />
  </View>
);

export const CollectionScreen: React.FC<Props> = ({
  owned,
  wishlist,
  onOpenTrack,
  onBuy,
  onDiscover,
  onRemoveWish,
  allWorks,
  onToggleWish,
  wishlistIds,
  purchase,
  playlists,
  onPlayList,
  onPlayFrom,
  onViewCard,
  onAddToPlaylist,
}) => {
  const t = useT();
  const titleTop = useTopInset(12); // 設定タブの見出しと同じ高さ（従来は 14）
  // 作品詳細の「戻る」の高さ。カードを眺める画面（PlayerScreen）と同じ位置に揃える
  const workNavTop = useTopInset(8);
  // 作品詳細（カードをタップした後の画面）の★／試聴／購入するの行の縦位置の
  // 運営調整（設定→ボタン位置調整のスライダー）。既定値(0)では今の位置の
  // まま変わらない。
  const layoutAdjust = useLayoutAdjustConfig();
  const { width: screenW, height: screenH } = useWindowDimensions();
  // 既定タブはマイプレイリスト（2026-09-24。以前は連作の全体像を先に見せる「すべて」）。
  const [seg, setSeg] = useState<Segment>('pl');
  // プレイリストのタブで出しているリストの id（消えていたら先頭のリスト）
  const [plSelected, setPlSelected] = useState<string | null>(null);
  // 「プレイリスト ▾」のプルダウン。開いている間はタブの横払いを止める
  const [menuOpen, setMenuOpen] = useState(false);
  const menuOpenRef = useRef(false);
  menuOpenRef.current = menuOpen;
  // プルダウンを出す高さ（タブの下端）
  const [tabsBottom, setTabsBottom] = useState(0);
  // 編集シート。'new' | プレイリストの id | null
  const [editorFor, setEditorFor] = useState<string | null>(null);
  // 自分のプレイリストの曲を長押ししたときのメニュー（外す／ほかに追加／並べ替え）。2026-10-18
  const [trackAction, setTrackAction] = useState<TrackActionTarget | null>(null);
  // 「すべて」の絞り込み（2026-10-18）。曲名の検索語と、選んだシリーズ（null＝すべて）
  const [allQuery, setAllQuery] = useState('');
  const [allSeries, setAllSeries] = useState<string | null>(null);
  // 「すべて」のシリーズを選ぶシートと、閉じているシリーズ（2026-10-19 岡さん案）
  const [seriesSheet, setSeriesSheet] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  // シリーズの並び（新しい順／名前順／所有が多い順）。選んだ並びは端末に覚える
  const [seriesSort, setSeriesSortState] = useState<SeriesSort>('new');
  useEffect(() => {
    AsyncStorage.getItem(SERIES_SORT_KEY)
      .then((v) => {
        if (v === 'new' || v === 'name' || v === 'owned') setSeriesSortState(v);
      })
      .catch(() => {});
  }, []);
  const setSeriesSort = (m: SeriesSort) => {
    setSeriesSortState(m);
    AsyncStorage.setItem(SERIES_SORT_KEY, m).catch(() => {});
  };
  const [purchaseTarget, setPurchaseTarget] = useState<CollectionItem | null>(null);
  // 枠タップで立ち上がる作品詳細（参照 .work）。null=閉じている
  const [detailId, setDetailId] = useState<string | null>(null);
  // 試聴中の trackId。ホーム（DiscoverScreen）と同じ expo-audio の使い方に揃える
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const preview = useAudioPlayer();
  // アプリ全体の再生（プレイリスト）。試聴と同時に鳴らさないために使う
  const playback = usePlaybackOptional();
  // ウィッシュリストから買った直後に出す一行（「《朝靄》は No. 003 の枠へ。」）
  const [movedNote, setMovedNote] = useState<string | null>(null);
  // タップされたタイルの画面絶対座標を測るための参照（再生画面の残像アニメーション用）
  const tileRefs = useRef<Map<string, View>>(new Map());

  // タブの横スワイプ切替。中身は縦スクロールの FlatList なので、
  // Capture 側で「明確に横」のジェスチャだけ先に引き取る。
  //   ・非 Capture だと FlatList が先に応答者になり、スワイプが届かないことがある
  //   ・横優位（|dx| > 1.4×|dy|）に限定するので、通常の縦スクロールは奪わない
  //   ・2026-10-13 リストが縦になってカードの横スワイプが無くなったので、どのタブでも払える。
  //     プルダウンが開いている間だけ止める
  const segSwipe = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_e, g) =>
        !menuOpenRef.current &&
        Math.abs(g.dx) > SWIPE_CLAIM_PX && Math.abs(g.dx) > Math.abs(g.dy) * SWIPE_H_RATIO,
      onPanResponderRelease: (_e, g) => {
        const far = Math.abs(g.dx) >= SWIPE_COMMIT_PX;
        const fast = Math.abs(g.vx) >= SWIPE_COMMIT_VX;
        if (!far && !fast) return; // 迷い程度の動きでは切り替えない
        // タブは SEGMENTS の並び。左スワイプ=次 / 右スワイプ=前。
        setSeg((prev) => {
          const i = SEGMENTS.indexOf(tabOf(prev));
          const next = i + (g.dx < 0 ? 1 : -1);
          return SEGMENTS[Math.max(0, Math.min(SEGMENTS.length - 1, next))];
        });
      },
    }),
  ).current;

  // 購入確認モーダル（PurchaseModal）用の金額表示。ストアのローカライズ価格を
  // だけを見せ、未取得のときは固定の金額で代用しない（確認画面が取り直す）。
  // 「購入する」ボタン自体には金額を出さない方針のため、ボタンラベル
  // （t('collection.buy')）には渡さず、確認モーダルの表示にだけ使う。
  const priceOf = (item: CollectionItem) =>
    purchase?.displayPriceOf(item.id);

  // 「すべて」の板に並べる作品。連作の定位置＝この配列の順序がそのまま枠の順序。
  const works = useMemo<CollectionItem[]>(() => {
    if (allWorks && allWorks.length) return allWorks;
    // フォールバック（部品デモ）。所有→ウィッシュの順で重複を除く
    const seen = new Set<string>();
    const merged: CollectionItem[] = [];
    for (const w of [...owned, ...wishlist]) {
      if (seen.has(w.id)) continue;
      seen.add(w.id);
      merged.push(w);
    }
    return merged;
  }, [allWorks, owned, wishlist]);

  const ownedIds = useMemo(() => new Set(owned.map((o) => o.id)), [owned]);
  const wishIds = useMemo(
    () => wishlistIds ?? new Set(wishlist.map((w) => w.id)),
    [wishlistIds, wishlist],
  );

  // 枠の状態は参照 render() と同じ3値。'none' は決定どおり A（番号のみ）で描く。
  const slotState = useCallback(
    (id: string): 'own' | 'wish' | 'none' =>
      ownedIds.has(id) ? 'own' : wishIds.has(id) ? 'wish' : 'none',
    [ownedIds, wishIds],
  );

  // 30秒試聴。ホームと同じく「もう一度押す＝止める」。
  const togglePreview = useCallback(
    (item: CollectionItem) => {
      if (previewingId === item.id) {
        preview.pause();
        setPreviewingId(null);
        return;
      }
      const url = item.previewUrl ?? (item.audioKey ? r2PreviewUrl(item.audioKey) : null);
      if (!url) return; // 試聴未設定
      // プレイリストが鳴っていたら一時停止してから試聴する（0.2.0 第 2 段階）
      playback?.pause();
      preview.replace({ uri: url });
      preview.play();
      setPreviewingId(item.id);
    },
    [previewingId, preview, playback],
  );

  const stopPreview = useCallback(() => {
    if (previewingId == null) return;
    preview.pause();
    setPreviewingId(null);
  }, [previewingId, preview]);


  // プレイリストが鳴り始めたら、この画面の試聴は止める
  const stopPreviewRef = useRef(stopPreview);
  stopPreviewRef.current = stopPreview;
  const onPbWillPlay = playback?.onWillPlay;
  useEffect(() => {
    if (!onPbWillPlay) return;
    return onPbWillPlay(() => stopPreviewRef.current());
  }, [onPbWillPlay]);

  // タブを移ったら試聴は止める（見えていない作品が鳴り続けないように）
  useEffect(() => {
    stopPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seg]);
  // 画面を離れるときの停止は「何もしない」のが正しい。
  // useAudioPlayer は内部の useReleasingSharedObject が unmount の cleanup で
  // player.release() を呼ぶ。そのフックはこの画面の先頭（238行目）で呼ばれている＝
  // React はフック宣言順に cleanup を走らせるので、release() が先に効く。
  // そのあとで pause() を呼ぶと解放済みのネイティブ shared object を触ることになり、
  // JS の fatal exception → RCTFatal → SIGABRT で落ちる（カードを押して再生画面や
  // ホームへ移った瞬間にこの画面が unmount されるため、そこで必ず踏む）。
  // release() 自体が再生を止めるので、音が鳴り続ける心配はない。

  const detail = useMemo(
    () => (detailId ? works.find((w) => w.id === detailId) ?? null : null),
    [detailId, works],
  );
  const detailOwned = detail ? ownedIds.has(detail.id) : false;
  const detailHasPreview = !!detail && !!(detail.previewUrl ?? detail.audioKey);
  // 詳細を開いても試聴は自動で鳴らさない。右上の EQ を押したときだけ鳴る
  // （2026-09-25 岡さん指示「試聴はデフォルト OFF」。HOME と同じ）
  useEffect(() => {
    setWorkFlipped(false);
  }, [detailId]);

  // ── 作品詳細のカード ────────────────────────────────────────────
  // 平らな Image ではなく、ホーム／再生画面と同じ CardGL を置く。タップで表↔裏、
  // 裏面は指で回せる。板・ウィッシュ・マイコレのどこから開いても同じカードを
  // 触ることになる（以前は所有タイルだけが本物のカードで、他は静止画だった）。
  // 寸法・見かけの大きさ・裏面の倍率は、すべて PlayerScreen（＝マイコレのタイルを
  // 押したときに開く面）と同じ式にする。どのタブから開いても、拡大したあとの
  // カードが同じ大きさ・同じ位置に着くようにするため。
  //
  // 2026-09-25: カードと番号・曲名・ボタンを一つの塊にして、残りの縦幅の中央に置く
  // （以前はカードだけを中央に置き、文字は画面の下端に寄せていたので、縦に長い
  // 端末ほどカードと曲名が離れて見えた）。塊が収まらない小さな端末では、カードの
  // ほうを縮めて収める。縦横比は PlayerScreen と同じ CARD_ASPECT（以前は 1.5 で、
  // 同じカードが開く場所によって少し寸詰まりに見えていた）。
  const [cardArea, setCardArea] = useState({ w: 0, h: 0 });
  const workFitW = cardArea.h > 0 ? (cardArea.h - WORK_INFO_H - 16) / CARD_ASPECT : Infinity;
  const workCardW = Math.floor(Math.max(120, Math.min(screenW - 96, 240, workFitW)));
  const workCardH = Math.round(workCardW * CARD_ASPECT);
  // 着地の見かけ倍率。以前は PlayerScreen のベールと同じ 1/1.08 に縮めていたが、
  // 2026-09-24 に「押したらカードが拡大して、HOME と同じ購入ボタン」へ改めたので、
  // 実寸（再生画面で流れているときと同じ大きさ）で着地させる。
  const CARD_FOCUS_SCALE = 1;
  // 裏面（フリップ後）の絶対サイズをホームと揃える。frame からの自動算出だと
  // 上限 1.28 に張り付いて裏面が「戻る」まで覆うので、PlayerScreen と同じく
  // ホームの裏面幅から逆算した値を明示的に渡す。
  const workBackScale = (homeCardWidth(screenH) * CARD_BACK_SCALE_MAX) / workCardW;
  // frame はカードを収める領域の実寸（上の cardArea）。裏面の持ち上げ量（枠高の3%）が
  // ここから決まる。画面全体を渡すと持ち上がりすぎるので、実測した領域を渡す。
  // 詳細のカードが裏を向いているか（裏返し中は角の★を隠す）
  const [workFlipped, setWorkFlipped] = useState(false);
  // カードの傾き(度)。裏返すと裏面はひと回り大きくなって真下の番号・曲名に
  // かかるので、HOME の左上の曲名と同じく、傾きに合わせて番号・曲名を消す
  const workRot = useSharedValue(0);
  const workInfoFade = useAnimatedStyle(() => {
    const r = Math.abs(workRot.value) % 360;
    const d = Math.min(r, 360 - r);
    return { opacity: interpolate(d, [0, 45], [1, 0], Extrapolation.CLAMP) };
  });
  const workCardFrame = useMemo(
    () => ({ width: cardArea.w, height: cardArea.h }),
    [cardArea.w, cardArea.h],
  );
  // 裏面の刻印。参照が変わるたび 1024×1536 の Skia サーフェスを同期生成するので、
  // 開いている作品が変わったときだけ作り直す（DiscoverScreen と同じ規律）。
  const workBackData = useMemo(
    () =>
      detail
        ? {
            title: detail.title,
            serial: detail.back?.serial ?? detail.serialNo,
            story: detail.back?.story ?? detail.subtitle,
            materials: detail.back?.materials,
            tuning: detail.back?.tuning,
            frequencies: detail.back?.frequencies,
            artist: detail.back?.artist,
            useCases: detail.back?.useCases,
            series: detail.back?.series,
          }
        : undefined,
    [detail],
  );

  // タイル→カードのフライトイン。マイコレのタイルから再生画面を開くときと同じ
  // 演出（PlayerScreen の①）を、この面の中で完結させる。押したタイルの矩形に
  // 同じ見かけサイズで重ねてから、詳細のカード位置へ 400ms で寄せる。
  const flightFrom = useRef<CardOrigin | null>(null);
  const workCardRef = useRef<View>(null);
  const cardTX = useSharedValue(0);
  const cardTY = useSharedValue(0);
  const cardScale = useSharedValue(CARD_FOCUS_SCALE);
  const cardFlightStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: cardTX.value },
      { translateY: cardTY.value },
      { scale: cardScale.value },
    ],
  }));

  // 詳細のカード枠のレイアウトが決まった瞬間に、押したタイルから飛ばす。
  // measureInWindow はアニメを載せていない外枠に対して呼ぶ（変形中のノードを
  // 測ると着地点がずれる）。
  const onWorkCardLayout = useCallback(() => {
    const from = flightFrom.current;
    const node = workCardRef.current;
    flightFrom.current = null;
    if (!from || !node) return;
    node.measureInWindow((x, y, w, h) => {
      if (!w || !h) return;
      const flight = { duration: 400, easing: Easing.out(Easing.cubic) };
      cardTX.value = from.x + from.width / 2 - (x + w / 2);
      cardTY.value = from.y + from.height / 2 - (y + h / 2);
      cardScale.value = from.width / w;
      cardTX.value = withTiming(0, flight);
      cardTY.value = withTiming(0, flight);
      // 着地は PlayerScreen のベールと同じ見かけ倍率
      cardScale.value = withTiming(CARD_FOCUS_SCALE, flight);
    });
  }, [CARD_FOCUS_SCALE, cardScale, cardTX, cardTY]);

  // 板／ウィッシュのタイル。押した矩形を測ってから詳細を開く（測れなければ
  // フライトインなしでそのまま開く＝演出が出ないだけで動作は同じ）。
  const detailRefs = useRef<Map<string, View>>(new Map());
  const openDetail = useCallback(async (id: string, refKey: string) => {
    const node = detailRefs.current.get(refKey);
    flightFrom.current = node ? await measureView(node) : null;
    setDetailId(id);
  }, []);

  // 詳細を閉じるときは変形をリセットする（次に開いたときに前回の残りから
  // 始まらないように）。
  const closeDetail = useCallback(() => {
    stopPreview();
    setDetailId(null);
    flightFrom.current = null;
    cardTX.value = 0;
    cardTY.value = 0;
    cardScale.value = CARD_FOCUS_SCALE;
  }, [CARD_FOCUS_SCALE, cardScale, cardTX, cardTY, stopPreview]);
  // 作品詳細を開いているときの「戻る」は一覧へ
  useHardwareBack(() => {
    if (!detailId) return false;
    closeDetail();
  });

  // 購入成立でモーダルを閉じ、成立したときだけ onBuy を通知する。
  // コレクション側では演出を出さない（ホームの購入完了演出＝PurchaseParticles が正）。
  //
  // ただしウィッシュリストから買ったときだけは一行残す。ウィッシュリストのタイルは所有になった瞬間に
  // 黙って消える（wishlistItems から外れる）ので、そのままだと「買ったのに
  // 減った」という引き算の体験になる。どの枠へ移ったかを言い切ってから消す。
  useEffect(() => {
    if (!purchase) return;
    return purchase.onSuccess((trackId) => {
      setPurchaseTarget((prev) => (prev && prev.id === trackId ? null : prev));
      const bought = wishlist.find((w) => w.id === trackId);
      if (bought) {
        setMovedNote(
          t('collection.movedTo', { title: bought.title, serial: bought.serialNo ?? '' }).trim(),
        );
        onBuy(bought);
      }
    });
  }, [purchase, wishlist, onBuy, t]);

  // 移動の一行は数秒で静かに引く（残し続けると通知のように読める）
  useEffect(() => {
    if (!movedNote) return;
    const id = setTimeout(() => setMovedNote(null), 3200);
    return () => clearTimeout(id);
  }, [movedNote]);

  // 3列: (画面幅 - 左右padding - 列間×2) / 3。タイルは aspect 2:3
  const colW = (screenW - PAD_X * 2 - COL_GAP * (COLS - 1)) / COLS;
  const colH = colW * 1.5;
  const wishW = (screenW - PAD_X * 2 - WISH_GAP * (WISH_COLS - 1)) / WISH_COLS;
  const wishH = wishW * 1.5;

  // マイコレ／ウィッシュリストは、通し番号（serialNo）の昇順に並べ替えてから使う
  // （bySerialAsc）。props の順は discoverTracks の取得順＝新着順のままなので、
  // 並べ替えないと「前詰め」で詰めた先頭の枠に新着順で入ってしまう。
  const ownedSorted = useMemo(() => [...owned].sort(bySerialAsc), [owned]);
  const wishlistSorted = useMemo(() => [...wishlist].sort(bySerialAsc), [wishlist]);

  // ── 縦リスト（所有カード／プレイリスト）に渡す行 ──
  const ownedRows = useMemo<PlaylistItem[]>(
    () =>
      ownedSorted.map((c) => ({
        id: c.id,
        title: c.title,
        artworkUrl: c.artworkUrl,
        serialNo: c.serialNo,
        artist: c.back?.artist,
        audioKey: c.audioKey,
      })),
    [ownedSorted],
  );
  const ownedRowById = useMemo(() => new Map(ownedRows.map((o) => [o.id, o])), [ownedRows]);
  // 端末に保存した曲（所有曲のうち、保存が済んだもの）
  const dl = useDownloads();
  const dlRows = ownedRows.filter((r) => dl.stateOf(r.audioKey || r.id).status === 'done');
  const lists = playlists?.lists ?? [];
  // 選んでいたリストが消えていたら先頭のリスト
  const currentList = lists.find((p) => p.id === plSelected) ?? lists[0] ?? null;
  const listRows = useMemo<PlaylistItem[]>(
    () =>
      currentList
        ? currentList.trackIds.map((id) => ownedRowById.get(id)).filter((x): x is PlaylistItem => !!x)
        : [],
    [currentList, ownedRowById],
  );

  // ── プルダウンと編集シート ──
  const onTabPress = (k: Segment) => {
    if (k === 'pl') {
      // 2026-10-15 岡さん指摘: タブは表示の切り替えだけにする（所有カード→プレイリスト→すべて
      // と渡るたびにシートを閉じる1タップが増えていた）。選ぶ・作るは見出しのリスト名（▾）から。
      // すでにこのタブにいるときにもう一度押したら、シートを開く（見出しが空状態で出ない時の入口）
      if (tabOf(seg) !== 'pl') {
        setMenuOpen(false);
        setSeg('pl');
      } else {
        setMenuOpen(true);
      }
      return;
    }
    setMenuOpen(false);
    setSeg(k);
  };
  const onMenuSelect = (key: string) => {
    setMenuOpen(false);
    if (key === WISHLIST_KEY) {
      setSeg('wish');
      return;
    }
    if (key === DOWNLOADS_KEY) {
      setSeg('dl');
      return;
    }
    setPlSelected(key);
    setSeg('pl');
  };
  const editing = editorFor && editorFor !== 'new' ? lists.find((p) => p.id === editorFor) ?? null : null;
  const editorInitial = useMemo(
    () => (editing ? { name: editing.name, trackIds: editing.trackIds } : null),
    [editing],
  );
  const onEditorDone = (name: string, trackIds: string[]) => {
    if (!playlists) return;
    if (editorFor === 'new') {
      const id = playlists.create(name, trackIds);
      setPlSelected(id);
      setSeg('pl');
    } else if (editorFor) {
      playlists.rename(editorFor, name);
      playlists.setTracks(editorFor, trackIds);
    }
    setEditorFor(null);
  };
  const deleteList = (id: string) => {
    playlists?.remove(id);
    if (plSelected === id) setPlSelected(null);
  };
  const menuSelected =
    seg === 'wish' ? WISHLIST_KEY : seg === 'dl' ? DOWNLOADS_KEY : seg === 'pl' ? currentList?.id ?? null : null;

  // マイコレは常に21枠。所有分を先頭から詰め、残りは番号だけの空枠にする。
  const mineSlots: MineSlot[] = Array.from({ length: TOTAL_SLOTS }, (_, i) => ({
    key: ownedSorted[i]?.id ?? `empty-${i}`,
    item: ownedSorted[i] ?? null,
    no: String(i + 1).padStart(2, '0'),
  }));

  // ── マイコレの1枠 ──
  const renderMineSlot = ({ item: slot, index }: { item: MineSlot; index: number }) => (
    <Animated.View
      key={`mine-${slot.key}`}
      entering={FadeInUp.duration(420).delay((index % 8) * 55)}
      style={{ width: colW, marginBottom: ROW_GAP }}
    >
      {slot.item ? (
        <Pressable
          ref={(el) => {
            if (el) tileRefs.current.set(slot.key, el);
            else tileRefs.current.delete(slot.key);
          }}
          onPress={async () => {
            const id = slot.item!.id;
            const node = tileRefs.current.get(slot.key);
            if (!node) {
              onOpenTrack(id);
              return;
            }
            const tappedOrigin = await measureView(node);
            // 今この画面に見えている所有済みタイル全部（tileRefs は所有タイルにしか
            // ref を張らないので、ここに集まっているのはすべて所有分）を同時に測る。
            const ownedById = new Map(owned.map((o) => [o.id, o]));
            const measured = await Promise.all(
              Array.from(tileRefs.current.entries()).map(async ([key, n]) => {
                const item = ownedById.get(key);
                if (!item) return null;
                const origin = await measureView(n);
                return { uri: item.artworkUrl, origin };
              }),
            );
            const afterimages = measured.filter((m): m is CardOriginItem => m !== null);
            onOpenTrack(id, tappedOrigin, afterimages);
          }}
        >
          <MetalTile uri={slot.item.artworkUrl} w={colW} h={colH} />
          {/* 所有タイルの番号: 上6px・opacity.65 */}
          <Text style={styles.filledNum}>{slot.no}</Text>
        </Pressable>
      ) : (
        // マイコレの空枠は常に番号だけの「空」表示にする（Coming Soon の
        // 特別扱いはしない。連作の実体数は「すべて」タブ側の判断材料）。
        <View style={[styles.emptySlot, { width: colW, height: colH }]}>
          <Text style={styles.slotNum}>{slot.no}</Text>
        </View>
      )}
    </Animated.View>
  );

  // 枠の通し番号。serialNo（'No. 003'）があれば数字だけ取り出し、無ければ並び順。
  // マイコレの空枠と同じ2桁の字組に揃えて、同じ番号軸で読めるようにする。
  const slotNo = (item: CollectionItem, index: number) => {
    const digits = item.serialNo?.replace(/[^0-9]/g, '');
    return (digits && digits.replace(/^0+(?=\d)/, '').padStart(2, '0')) ||
      String(index + 1).padStart(2, '0');
  };

  // ── 「すべて」はシリーズごとの区切り（2026-10-19 岡さん案「FR シリーズ選択」） ──
  // 最初の 1 曲からシリーズに入れる運用になったので、板を 21 枠の盤ではなくシリーズの
  // 塊で並べる（シリーズが増えても 1 本の板が延びるだけにならないように）。
  //   ・新しいシリーズが上（シリーズの中でいちばん大きい通し番号で比べる）
  //   ・シリーズの中は通し番号の大きい順（新しい曲が先）
  //   ・見出しは上に留まり、押すとそのシリーズを閉じる／開く。右に「所有 / 全曲」
  //   ・シリーズの無い曲は最後に「シリーズ未設定」としてまとめる
  //   ・空席（Coming Soon）はもう出さない（シリーズの全曲＝出ている作品の数）
  const seriesGroups = useMemo(() => {
    const map = new Map<string, CollectionItem[]>();
    for (const w of works) {
      const k = w.back?.series?.trim() || NO_SERIES;
      const list = map.get(k);
      if (list) list.push(w);
      else map.set(k, [w]);
    }
    const groups = Array.from(map.entries()).map(([key, items]) => {
      const sorted = [...items].sort((a, b) => serialDigits(b) - serialDigits(a));
      const top = sorted.reduce((m, x) => {
        const n = serialDigits(x);
        return Number.isFinite(n) ? Math.max(m, n) : m;
      }, -1);
      return {
        key,
        name: key === NO_SERIES ? t('collection.seriesNone') : key,
        items: sorted,
        owned: sorted.filter((x) => ownedIds.has(x.id)).length,
        total: sorted.length,
        top,
      };
    });
    return groups.sort((a, b) => {
      if (a.key === NO_SERIES) return 1;
      if (b.key === NO_SERIES) return -1;
      if (seriesSort === 'name') return a.name.localeCompare(b.name, 'ja');
      if (seriesSort === 'owned') return b.owned - a.owned || b.top - a.top;
      return b.top - a.top;
    });
  }, [works, ownedIds, t, seriesSort]);
  const namedSeriesCount = seriesGroups.filter((g) => g.key !== NO_SERIES).length;
  const queryNorm = allQuery.trim().toLowerCase();
  const filtering = !!queryNorm || !!allSeries;
  // 選んだシリーズが消えたら「すべて」へ戻す
  useEffect(() => {
    if (allSeries && !seriesGroups.some((g) => g.key === allSeries)) setAllSeries(null);
  }, [allSeries, seriesGroups]);
  const allSections = useMemo(() => {
    const out: AllSection[] = [];
    for (const g of seriesGroups) {
      if (allSeries && g.key !== allSeries) continue;
      const hit = queryNorm
        ? g.items.filter((x) =>
            `${x.title} ${x.serialNo ?? ''} ${x.back?.artist ?? ''}`.toLowerCase().includes(queryNorm),
          )
        : g.items;
      if (hit.length === 0) continue;
      // 検索中は閉じたシリーズも開いて見せる（当たった曲が隠れないように）
      const open = !!queryNorm || !collapsed.has(g.key);
      const rows: AllRow[] = [];
      if (open) {
        for (let i = 0; i < hit.length; i += COLS) {
          rows.push({ key: `${g.key}-${i}`, cells: hit.slice(i, i + COLS) });
        }
      }
      out.push({ key: g.key, name: g.name, owned: g.owned, total: g.total, open, data: rows });
    }
    return out;
  }, [seriesGroups, allSeries, queryNorm, collapsed]);
  const toggleSeries = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const pickedGroup = allSeries ? seriesGroups.find((g) => g.key === allSeries) ?? null : null;

  // ── 「すべて」の板の1枠（参照 .slot の3状態） ──
  //   own  … 金属フレーム（マイコレと同じ MetalTile）
  //   wish … 沈んだアート＋シアンの内枠＋★
  //   none … 番号のみ（決定 A。未発表作品の存在を予告しない）
  //
  // ※ 沈み方は参照の filter: brightness(.52) saturate(.62) 相当。RN の Image に
  //   CSS フィルタは無いので、黒地の上に opacity .52 で重ねて brightness だけ
  //   合わせている（彩度は落としていない）。グリッド全枠に ColorMatrix を敷くと
  //   スクロールが重くなるため、ここは明度合わせに留める。
  const renderBoardSlot = (item: CollectionItem, no: string, index: number) => {
    const state = slotState(item.id);
    return (
      <Animated.View
        key={`all-${item.id}`}
        entering={FadeInUp.duration(420).delay((index % 8) * 55)}
        style={{ width: colW, marginBottom: ROW_GAP }}
      >
        <Pressable
          ref={(el) => {
            if (el) detailRefs.current.set(`all-${item.id}`, el);
            else detailRefs.current.delete(`all-${item.id}`);
          }}
          onPress={() => openDetail(item.id, `all-${item.id}`)}
        >
          {state === 'own' ? (
            <>
              <MetalTile uri={item.artworkUrl} w={colW} h={colH} />
              <Text style={styles.filledNum}>{no}</Text>
            </>
          ) : (
            // 未所有（ウィッシュリスト登録の有無を問わず）は、実体のある作品なので
            // 番号だけの空枠ではなくアートを薄暗く（opacity .52）表示する。
            // ウィッシュ登録済みだけ★バッジとシアンの縁を足して区別する。
            <View style={[styles.boardWish, { width: colW, height: colH }]}>
              <Image
                source={{ uri: item.artworkUrl }}
                style={{ width: colW, height: colH, opacity: 0.52 }}
                resizeMode="cover"
              />
              <View
                style={[styles.boardWishEdge, state !== 'wish' && styles.boardDimEdge]}
                pointerEvents="none"
              />
              <Text
                style={[styles.filledNum, state === 'wish' ? styles.boardWishNum : styles.boardDimNum]}
              >
                {no}
              </Text>
              {state === 'wish' && (
                <View style={styles.boardWishStar} pointerEvents="none">
                  <StarIcon size={13} filled />
                </View>
              )}
            </View>
          )}
        </Pressable>
      </Animated.View>
    );
  };

  // ── ウィッシュの1枠（2列・角丸13.9px） ──
  // v98 は購入ボタンをアートの上に重ねていたが、曲名と2段に積むとアートの
  // 下 1/3 が潰れる。作品を覆わないよう、タイル内には通し番号と曲名だけを残し、
  // 購入はタイルの外（下段・全幅）へ出した。
  //   ※ v98_FIX 台帳の変更禁止値（2列 / 角丸13.9 / gap12）はそのまま維持している。
  //     動かしたのは .wl-btn の位置だけ。ハンドオフには差分として記載が要る。
  const renderWish = ({ item, index }: { item: CollectionItem; index: number }) => (
    <Animated.View
      key={`wish-${item.id}`}
      entering={FadeInUp.duration(420).delay((index % 8) * 55)}
      // 行の間は 24。ボタンとカードの間（8）より狭いと、ボタンが下の段のカードに
      // 付いて見えた（列の間の 12 は台帳どおり）
      style={{ width: wishW, marginBottom: 24 }}
    >
      {/* タップ＝作品詳細。マイコレのタイル（タップ＝再生）と同じ「押したら
          その作品が立ち上がる」挙動に揃える。以前はホームの該当カードへ
          飛ばしていたが、コレクションを見ている最中に画面ごと持って行かれる
          ので、この面の中で購入と★まで完結させる。 */}
      <Pressable
        ref={(el) => {
          if (el) detailRefs.current.set(`wish-${item.id}`, el);
          else detailRefs.current.delete(`wish-${item.id}`);
        }}
        onPress={() => openDetail(item.id, `wish-${item.id}`)}
        style={styles.wishSlot}
      >
        <Image
          source={{ uri: item.artworkUrl }}
          style={{ width: wishW, height: wishH }}
          resizeMode="cover"
        />

        {/* 通し番号。マイコレの空枠・所有枠と同じ字組で、連作の同じ軸に載せる */}
        {!!item.serialNo && (
          <Text style={styles.wishSerial} numberOfLines={1}>
            {item.serialNo}
          </Text>
        )}

        {/* ★（塗り）＝ウィッシュリストから外す。ホームまで戻らずここで畳めるように */}
        {onRemoveWish && (
          <Pressable
            style={styles.wishStar}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={t('collection.wishRemove')}
            onPress={() => onRemoveWish(item.id)}
          >
            <StarIcon size={15} filled />
          </Pressable>
        )}

        {/* 下部グラデ＋曲名（.wl-go） */}
        <View style={styles.wishGo}>
          <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
            <Defs>
              <SvgLinear id="wgo" x1="0" y1="1" x2="0" y2="0">
                <Stop offset="0" stopColor="#05040c" stopOpacity={0.9} />
                <Stop offset="1" stopColor="#05040c" stopOpacity={0} />
              </SvgLinear>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill="url(#wgo)" />
          </Svg>
          <Text style={styles.wishName} numberOfLines={1}>{item.title}</Text>
        </View>
      </Pressable>

      {/* 試聴と購入はアートの外・横並び。ウィッシュリストは「まだ持っていない」を
          並べる場なので、所有側の「タップ＝再生」に対して、ここは
          「聴いてから決める」の 2 手（試聴／購入）を必ず出す。 */}
      <View style={styles.wishActs}>
        <Pressable
          style={({ pressed }) => [
            styles.wishBtn,
            styles.wishActBtn,
            previewingId === item.id && styles.wishBtnOn,
            pressed && { opacity: 0.85 },
          ]}
          onPress={() => togglePreview(item)}
        >
          <Text style={styles.wishBtnLabel} numberOfLines={1}>
            {previewingId === item.id ? t('collection.previewStop') : t('collection.preview')}
          </Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [
            styles.wishBtn,
            styles.wishActBtn,
            styles.wishBuyBtn,
            pressed && { opacity: 0.85 },
          ]}
          onPress={() => {
            stopPreview();
            purchase?.dismiss(); // 前回の失敗表示を持ち越さない
            setPurchaseTarget(item);
          }}
        >
          <Text style={[styles.wishBtnLabel, styles.wishBuyLabel]} numberOfLines={1}>
            {t('collection.buy')}
          </Text>
        </Pressable>
      </View>
    </Animated.View>
  );

  // ── ウィッシュリストの見出し（直前の移動の一行のみ） ──
  // 「全○作品｜所有○・ウィッシュリスト○」の進捗表示は撤去（2026-09-19 指示）。
  // 進捗バーも置かない。ウィッシュリストは「まだ持っていない」を並べる場なので、
  // 達成度を煽る形にすると PRICING.md の「煽らない・売り込まない」から外れる。
  // ウィッシュリストはプレイリストのタブの中の1つ。見出しの名前（▾）から他のリストへ切り替える
  const renderWishHeader = () => (
    <>
      {seg === 'wish' && (
        <Pressable
          onPress={() => setMenuOpen(true)}
          hitSlop={8}
          style={({ pressed }) => [styles.listSwitch, pressed && { opacity: 0.6 }]}
          accessibilityRole="button"
          accessibilityLabel={t('playlist.switch')}
        >
          <Text style={styles.listSwitchText}>{t('collection.wishlist')}</Text>
          <Text style={styles.listSwitchChevron}>▾</Text>
        </Pressable>
      )}
      {movedNote ? (
        <View style={styles.wishHeader}>
          <Text style={styles.wishMoved}>{movedNote}</Text>
        </View>
      ) : null}
    </>
  );

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor={PLAYLIST_BACKGROUND} />
      <PlaylistBackdrop width={screenW} height={screenH} />

      {/* タイトル（.skh: 上58px / 18px / 字間.05em）
          作品詳細が開いている間は消す。見出し「コレクション」と詳細の「戻る」は
          ほぼ同じ高さに出るので、幕越しに重なって読めなくなるため。
          アンマウントせず opacity で消すのは、後ろの盤がガタつかないように。 */}
      <Text style={[styles.skh, { paddingTop: titleTop }, !!detail && styles.hiddenWhileWork]}>
        {t('collection.title')}
      </Text>

      {/* タブ（.col-tabs: 左右22px / 下線 rgba(96,206,224,.15)） */}
      <View
        style={[styles.colTabs, !!detail && styles.hiddenWhileWork]}
        pointerEvents={detail ? 'none' : 'auto'}
        onLayout={(e) => {
          const { y, height } = e.nativeEvent.layout;
          setTabsBottom(y + height);
        }}
      >
        {SEGMENTS.map((k) => {
          // 参照 .cnt: 0 件のときは数字を出さない（空の枠を数字で強調しない）。
          // 件数を出すのは「すべて」だけ（2026-09-19・09-25）。
          const count = k === 'all' ? works.length : 0;
          const label =
            k === 'all'
              ? t('collection.all')
              : k === 'mine'
              ? t('playlist.allOwned')
              : t('collection.playlists');
          const on = tabOf(seg) === k;
          return (
            <Pressable
              key={k}
              style={styles.colTab}
              onPress={() => onTabPress(k)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
            >
              <Text style={[styles.colTabText, on && styles.colTabTextOn]} numberOfLines={1}>
                {label}
                {count > 0 ? ` ${count}` : ''}
              </Text>
              {on && <View style={styles.colTabUnderline} />}
            </Pressable>
          );
        })}
      </View>

      {/* グリッド（上端フェード付き）。横スワイプでマイコレ↔ウィッシュを切替 */}
      <View style={styles.pagesWrap} {...segSwipe.panHandlers}>
        {seg === 'all' ? (
          <SectionList<AllRow, AllSection>
            sections={allSections}
            key="all"
            keyExtractor={(row) => row.key}
            stickySectionHeadersEnabled
            contentContainerStyle={styles.allPages}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item: row, index }) => (
              <View style={styles.allRow}>
                {row.cells.map((c, j) => renderBoardSlot(c, slotNo(c, 0), index * COLS + j))}
              </View>
            )}
            renderSectionHeader={({ section }) => {
              const full = section.total > 0 && section.owned === section.total;
              return (
                <Pressable
                  onPress={() => toggleSeries(section.key)}
                  style={({ pressed }) => [styles.secHead, pressed && { opacity: 0.75 }]}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: section.open }}
                  accessibilityLabel={t('collection.seriesToggle', { name: section.name })}
                >
                  <View style={styles.secHeadName}>
                    <Text style={[styles.secChevron, !section.open && styles.secChevronClosed]}>▾</Text>
                    <Text style={styles.secName} numberOfLines={1}>{section.name}</Text>
                  </View>
                  <Text style={[styles.secCount, full && styles.secCountFull]}>
                    {`${section.owned} / ${section.total}`}
                  </Text>
                </Pressable>
              );
            }}
            // 2026-10-18 曲名の検索。2026-10-19 シリーズは丸いタブの横並びから、1 行の
            // 「すべてのシリーズ ▾」＋選ぶシートへ（シリーズが増えても 1 行で済むように）
            ListHeaderComponent={
              <View style={[styles.filterWrap, styles.allFilter]}>
                <View style={styles.searchBox}>
                  <Text style={styles.searchMark}>⌕</Text>
                  <TextInput
                    value={allQuery}
                    onChangeText={setAllQuery}
                    placeholder={t('collection.searchTitle')}
                    placeholderTextColor="rgba(148,152,190,0.6)"
                    style={styles.searchInput}
                    returnKeyType="search"
                    clearButtonMode="while-editing"
                    autoCorrect={false}
                    accessibilityLabel={t('collection.searchTitle')}
                  />
                  {!!allQuery && (
                    <Pressable
                      hitSlop={8}
                      onPress={() => setAllQuery('')}
                      accessibilityRole="button"
                      accessibilityLabel={t('collection.clearFilter')}
                    >
                      <Text style={styles.searchClear}>×</Text>
                    </Pressable>
                  )}
                </View>
                {namedSeriesCount > 0 && (
                  <Pressable
                    onPress={() => setSeriesSheet(true)}
                    style={({ pressed }) => [styles.seriesPick, pressed && { opacity: 0.7 }]}
                    accessibilityRole="button"
                    accessibilityHint={t('collection.seriesTitle')}
                  >
                    <View style={styles.seriesPickName}>
                      <Text style={styles.seriesPickText} numberOfLines={1}>
                        {pickedGroup ? pickedGroup.name : t('collection.allSeries')}
                      </Text>
                      <Text style={styles.seriesPickChevron}>▾</Text>
                    </View>
                    <Text style={styles.seriesPickCount}>
                      {pickedGroup
                        ? `${pickedGroup.owned} / ${pickedGroup.total}`
                        : t('collection.seriesCount', { n: namedSeriesCount })}
                    </Text>
                  </Pressable>
                )}
              </View>
            }
            ListEmptyComponent={
              filtering ? (
                <View style={styles.noMatch}>
                  <Text style={styles.noMatchText}>{t('collection.noMatch')}</Text>
                  <Pressable
                    onPress={() => {
                      setAllQuery('');
                      setAllSeries(null);
                    }}
                    accessibilityRole="button"
                  >
                    <Text style={styles.noMatchClear}>{t('collection.clearFilter')}</Text>
                  </Pressable>
                </View>
              ) : null
            }
          />
        ) : seg === 'mine' && playlists ? (
          <MyPlaylists
            tracks={ownedRows}
            title={t('playlist.allOwned')}
            source={ALL_OWNED}
            onPlayFrom={(ids, startId, source) => onPlayFrom?.(ids, startId, source)}
            onPlayAll={(ids, source) => onPlayList?.(ids, undefined, source)}
            onAddToPlaylist={onAddToPlaylist ? (it) => onAddToPlaylist({ id: it.id, title: it.title }) : undefined}
            onDiscover={onDiscover}
          />
        ) : seg === 'dl' && playlists ? (
          <MyPlaylists
            variant="downloads"
            tracks={dlRows}
            title={t('download.listName')}
            source={DOWNLOADS_KEY}
            onTitlePress={() => setMenuOpen(true)}
            onPlayFrom={(ids, startId, source) => onPlayFrom?.(ids, startId, source)}
            onPlayAll={(ids, source) => onPlayList?.(ids, undefined, source)}
            onAddToPlaylist={onAddToPlaylist ? (it) => onAddToPlaylist({ id: it.id, title: it.title }) : undefined}
          />
        ) : seg === 'pl' && playlists ? (
          currentList ? (
            <MyPlaylists
              key={currentList.id}
              tracks={listRows}
              title={currentList.name}
              source={currentList.id}
              onPlayFrom={(ids, startId, source) => onPlayFrom?.(ids, startId, source)}
              onPlayAll={(ids, source) => onPlayList?.(ids, undefined, source)}
              onAddToPlaylist={onAddToPlaylist ? (it) => onAddToPlaylist({ id: it.id, title: it.title }) : undefined}
              // 右端は曲の操作、長押しは直接並べ替え。
              onRowAction={(it) => setTrackAction({ id: it.id, title: it.title, listName: currentList.name })}
              onReorder={(from, to) => {
                if (!listRows[from] || !listRows[to]) return;
                playlists.setTracks(currentList.id, movePlaylistTrack(currentList.trackIds, listRows[from].id, listRows[to].id));
              }}
              onEdit={() => setEditorFor(currentList.id)}
              onTitlePress={() => setMenuOpen(true)}
            />
          ) : (
            // まだプレイリストが 1 つも無い
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>{t('playlist.noListsTitle')}</Text>
              <Text style={styles.emptyBody}>{t('playlist.noListsBody')}</Text>
              <Pressable
                style={({ pressed }) => [styles.discoverBtn, pressed && { opacity: 0.8 }]}
                onPress={() => {
                  setMenuOpen(false);
                  setEditorFor('new');
                }}
              >
                <Text style={styles.discoverLabel}>{`＋ ${t('playlist.new')}`}</Text>
              </Pressable>
            </View>
          )
        ) : seg === 'mine' ? (
          <FlatList
            data={mineSlots}
            key="mine"
            keyExtractor={(s) => s.key}
            renderItem={renderMineSlot}
            numColumns={COLS}
            columnWrapperStyle={{ gap: COL_GAP }}
            contentContainerStyle={styles.pages}
            showsVerticalScrollIndicator={false}
          />
        ) : wishlist.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{t('collection.emptyTitle')}</Text>
            <Text style={styles.emptyBody}>{t('collection.emptyBody')}</Text>
            <Pressable
              style={({ pressed }) => [styles.discoverBtn, pressed && { opacity: 0.8 }]}
              onPress={onDiscover}
            >
              <Text style={styles.discoverLabel}>{t('collection.discover')}</Text>
            </Pressable>
          </View>
        ) : (
          <FlatList
            data={wishlistSorted}
            key="wish"
            keyExtractor={(i) => i.id}
            renderItem={renderWish}
            ListHeaderComponent={renderWishHeader}
            numColumns={WISH_COLS}
            columnWrapperStyle={{ gap: WISH_GAP }}
            contentContainerStyle={styles.pages}
            showsVerticalScrollIndicator={false}
          />
        )}
        <TopFade w={screenW} />
      </View>

      {/* 「すべて」のシリーズを選ぶシート（2026-10-19） */}
      <Modal
        visible={seriesSheet}
        transparent
        animationType="slide"
        onRequestClose={() => setSeriesSheet(false)}
      >
        <Pressable style={styles.sheetDim} onPress={() => setSeriesSheet(false)} />
        <View style={[styles.seriesSheet, { maxHeight: screenH * 0.72 }]}>
          <View style={styles.sheetGrab} />
          <View style={styles.sheetHead}>
            <Text style={styles.sheetTitle}>{t('collection.seriesTitle')}</Text>
            <Text style={styles.sheetCount}>{t('collection.seriesCount', { n: namedSeriesCount })}</Text>
          </View>
          <View style={styles.sortRow}>
            {SERIES_SORTS.map((m) => (
              <Pressable
                key={m}
                onPress={() => setSeriesSort(m)}
                style={[styles.sortChip, seriesSort === m && styles.sortChipOn]}
                accessibilityRole="button"
                accessibilityState={{ selected: seriesSort === m }}
              >
                <Text style={[styles.sortChipText, seriesSort === m && styles.sortChipTextOn]}>
                  {t(`collection.sort.${m}`)}
                </Text>
              </Pressable>
            ))}
          </View>
          <ScrollView contentContainerStyle={styles.sheetList}>
            {[null, ...seriesGroups].map((g, i) => {
              const key = g?.key ?? null;
              const on = allSeries === key;
              const full = !!g && g.owned === g.total;
              return (
                <React.Fragment key={key ?? '__all'}>
                  <Pressable
                    onPress={() => {
                      setAllSeries(key);
                      setSeriesSheet(false);
                    }}
                    style={({ pressed }) => [styles.sheetRow, pressed && styles.sheetRowPressed]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                  >
                    <View style={[styles.sheetDot, on && styles.sheetDotOn]} />
                    <Text style={[styles.sheetName, on && styles.sheetNameOn]} numberOfLines={1}>
                      {g ? g.name : t('collection.allSeries')}
                    </Text>
                    <Text style={[styles.sheetRowCount, full && styles.secCountFull]}>
                      {g ? `${g.owned} / ${g.total}` : t('collection.cardsCount', { n: works.length })}
                    </Text>
                  </Pressable>
                  {i === 0 && <View style={styles.sheetSep} />}
                </React.Fragment>
              );
            })}
          </ScrollView>
        </View>
      </Modal>

      {/* 「プレイリスト ▾」のプルダウン（タブの下に重ねる） */}
      {playlists && (
        <PlaylistMenu
          visible={menuOpen && !detail}
          top={tabsBottom}
          lists={lists}
          wishCount={wishlist.length}
          dlCount={dlRows.length}
          selected={menuSelected}
          onSelect={onMenuSelect}
          onNew={() => {
            setMenuOpen(false);
            setEditorFor('new');
          }}
          onEdit={(id) => {
            setMenuOpen(false);
            setEditorFor(id);
          }}
          onDelete={deleteList}
          onClose={() => setMenuOpen(false)}
        />
      )}

      {/* プレイリストの編集シート（新規・編集）。削除はプルダウンからも、ここからもできる */}
      {playlists && (
        <PlaylistEditor
          visible={editorFor != null}
          initial={editorInitial}
          defaultName={t('playlist.defaultName', { n: lists.length + 1 })}
          owned={ownedRows as EditorTrack[]}
          onDone={onEditorDone}
          onCancel={() => setEditorFor(null)}
          onDelete={
            editing
              ? () => {
                  deleteList(editing.id);
                  setEditorFor(null);
                }
              : undefined
          }
          // 下書きの並びのまま流す。作り途中（まだ保存していない新しいリスト）は目印なし
          onPlayTrack={
            onPlayFrom
              ? (ids, id) => onPlayFrom(ids, id, editorFor && editorFor !== 'new' ? editorFor : undefined)
              : undefined
          }
        />
      )}

      {/* 自分のプレイリストの曲を長押し → この曲のメニュー（2026-10-18） */}
      {playlists && (
        <TrackActionSheet
          target={trackAction}
          onClose={() => setTrackAction(null)}
          onRemove={() => {
            if (!trackAction || !currentList) return;
            playlists.setTracks(currentList.id, currentList.trackIds.filter((x) => x !== trackAction.id));
            showToast(t('playlist.removedFrom', { title: trackAction.title, name: currentList.name }));
            setTrackAction(null);
          }}
          onAddToOther={() => {
            if (!trackAction) return;
            const { id, title } = trackAction;
            setTrackAction(null);
            onAddToPlaylist?.({ id, title });
          }}
        />
      )}

      {/* 枠タップで立ち上がる作品（参照 .work）。所有なら「再生する」、
          未所有なら ★ / 30秒 試聴 / 迎える の3手。ここが「再生ではなく試聴と購入」の実体。 */}
      {detail && (
        <View style={[styles.work, { paddingTop: workNavTop }]}>
          {/* 背景は PlayerScreen のベールと同じ組み立て＝暗幕＋作品アートを
              blurRadius 40 で薄く敷く。素通しの幕（.78）だと後ろの盤の細部が
              そのまま読めてしまい、特にウィッシュの2列（大きく明るいアート）が
              うるさかった。かといって真っ黒だと沈むので、ぼかしたアートで
              柔らかい下地を作る。 */}
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <Image
              source={{ uri: detail.artworkUrl }}
              style={styles.workBgImage}
              blurRadius={40}
            />
          </View>

          <View style={styles.workTop}>
            <Pressable hitSlop={10} onPress={closeDetail}>
              <Text style={styles.workBackLabel}>{`‹ ${t('collection.back')}`}</Text>
            </Pressable>
            {/* 右上の EQ＝試聴のオン・オフ（HOME の右上と同じ）。未購入の曲だけ */}
            {!detailOwned && detailHasPreview && (
              <Pressable
                hitSlop={14}
                onPress={() => togglePreview(detail)}
                accessibilityRole="button"
                accessibilityState={{ selected: previewingId === detail.id }}
                accessibilityLabel={
                  previewingId === detail.id ? t('collection.previewStop') : t('collection.preview')
                }
              >
                <EqBars active={previewingId === detail.id} keepIdle dim={previewingId !== detail.id} />
              </Pressable>
            )}
          </View>

          {/* カードと、その下の番号・曲名・ボタンを一つの塊にして、残りの縦幅の
              中央に置く（2026-09-25）。以前はカードだけを中央に置き、文字を画面の
              下端に並べていたので、縦に長い端末ほどカードと曲名が離れて見えた。
              塊はこの領域を測ってから出す（カードの寸法を領域に合わせるため）。 */}
          <View
            style={styles.workCardArea}
            onLayout={(ev) =>
              setCardArea({
                w: ev.nativeEvent.layout.width,
                h: ev.nativeEvent.layout.height,
              })
            }
          >
            {cardArea.h > 0 && (
              <View style={styles.workGroup}>
                {/* 外枠はアニメを載せない＝着地点の実測用。内側の Animated.View だけが
                    タイルから飛んでくる。CardGL の Canvas はカード実寸より外へはみ出す
                    ので、ここで overflow を切ってはいけない。 */}
                <View
                  ref={workCardRef}
                  onLayout={onWorkCardLayout}
                  style={{ width: workCardW, height: workCardH }}
                >
                  {/* 未所有でも沈めない。沈みが情報になるのは所有と並ぶ「すべて」の盤
                      だけで、1作品しか出ていないこの面では何とも比較されない。所有状態は
                      下のボタン（再生／購入する）と workShelf の一行で既に言い切っている。
                      加えて CardGL では opacity がカード全体（金属の縁・ハイライト・
                      落影まで）に効くため、参照 .wcard.dim の filter:brightness(.62)＝
                      画像だけを暗くする、とは別物になる。 */}
                  <Animated.View
                    style={[{ width: workCardW, height: workCardH }, cardFlightStyle]}
                  >
                    <CardGL
                      mode="flip"
                      backStyle="aluminum"
                      frontUri={detail.artworkUrl}
                      width={workCardW}
                      height={workCardH}
                      // 厚み 1mm 相当。PlayerScreen と同じ値に揃える（既定の
                      // 8.5/188.6 だと縁が3倍近く厚く見えて、マイコレから開いた
                      // カードと別物に見える）
                      depthRatio={0.016}
                      frame={workCardFrame}
                      backScale={workBackScale}
                      backData={workBackData}
                      onFlipChange={setWorkFlipped}
                      rotationOut={workRot}
                    />
                    {/* 右下の角に乗る★（HOME と同じ FavBead）。未購入の曲だけ。
                        裏返している間は隠す */}
                    {!detailOwned && onToggleWish && !workFlipped && (
                      <View style={styles.workBead} pointerEvents="box-none">
                        <FavBead
                          filled={wishIds.has(detail.id)}
                          onToggle={() => onToggleWish(detail.id)}
                        />
                      </View>
                    )}
                  </Animated.View>
                </View>

                {/* 番号と曲名。裏返すと消える（裏面が重なるため。HOME の曲名と同じ） */}
                <Animated.View style={[styles.workInfo, workInfoFade]} pointerEvents="none">
                  <Text style={styles.workNo} numberOfLines={1}>
                    {detail.serialNo ?? ' '}
                  </Text>
                  <Text style={styles.workTitle} numberOfLines={1}>{detail.title}</Text>
                </Animated.View>

                {/* HOME と同じ「周回する光」の購入ボタン。購入済みなら「再生」
                    （2026-09-24。以前の ★／試聴／購入する の横並びは曲名と重なっていた） */}
                <View style={styles.workBuy}>
                  <OrbitBuyButton
                    owned={detailOwned}
                    priceLabel={detailOwned ? undefined : purchase?.displayPriceOf(detail.id)}
                    state={purchase?.state === 'busy' ? 'pending' : 'idle'}
                    onPress={() => {
                      if (detailOwned) {
                        closeDetail();
                        onOpenTrack(detail.id);
                        return;
                      }
                      stopPreview();
                      purchase?.dismiss();
                      setPurchaseTarget(detail);
                    }}
                  />
                </View>

                <Text style={styles.workShelf} numberOfLines={1}>
                  {slotState(detail.id) === 'own'
                    ? t('collection.ownedHere')
                    : wishIds.has(detail.id)
                    ? t('collection.wishHere')
                    : ' '}
                </Text>
              </View>
            )}
          </View>
        </View>
      )}

      <PurchaseModal
        visible={purchaseTarget != null}
        target={
          purchaseTarget
            ? {
                id: purchaseTarget.id,
                title: purchaseTarget.title,
                priceLabel: priceOf(purchaseTarget),
                artworkUrl: purchaseTarget.artworkUrl,
              }
            : null
        }
        state={purchase?.state ?? 'idle'}
        reason={purchase?.reason}
        priceState={purchaseTarget ? purchase?.priceStateOf(purchaseTarget.id) : undefined}
        onRequestPrice={purchase?.refreshPrices}
        // 金額 / 確定ボタンのどちらも OS の課金シートを起動する。
        // 所有化と onBuy は成立してから（上の purchase.onSuccess）行う。
        onConfirm={() => {
          if (purchaseTarget) purchase?.start(purchaseTarget.id, purchaseTarget.priceJpy);
        }}
        onCancel={() => {
          setPurchaseTarget(null);
          purchase?.dismiss();
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  listSwitch: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', paddingTop: 14, paddingBottom: 12 },
  listSwitchText: { color: '#ECEEF7', fontSize: 20, fontWeight: '500', letterSpacing: 0.8 },
  listSwitchChevron: { color: '#60CEE0', fontSize: 11 },
  root: { flex: 1, backgroundColor: PLAYLIST_BACKGROUND },

  // .skh: padding 58px 22px 6px / 18px / 字間.05em / #ECEEF7
  skh: {
    paddingTop: 58,
    paddingHorizontal: PAD_X,
    paddingBottom: 6,
    fontSize: 18,
    letterSpacing: 0.9,
    color: C.text,
    fontFamily: JP_SERIF_FONT,
  },

  // .col-tabs / .col-tab
  colTabs: {
    flexDirection: 'row',
    marginHorizontal: PAD_X,
    borderBottomWidth: 1,
    borderBottomColor: C.tabBorder,
  },
  colTab: { flex: 1, paddingTop: 12, paddingBottom: 10, alignItems: 'center' },
  colTabText: { fontSize: 11, letterSpacing: 1.54, color: C.sub },
  colTabTextOn: { color: C.text },
  colTabUnderline: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: -1,
    height: 1.5,
    borderRadius: 1,
    backgroundColor: C.cyan,
  },

  // 「すべて」の絞り込み（2026-10-18）。検索欄と、横に並ぶシリーズの丸いタブ
  filterWrap: { marginBottom: 14, gap: 10 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: 'rgba(96,206,224,0.22)',
    borderRadius: 12,
    paddingHorizontal: 12,
    backgroundColor: 'rgba(255,255,255,0.03)',
  },
  searchMark: { color: C.sub, fontSize: 16 },
  searchInput: { flex: 1, minWidth: 0, color: C.text, fontSize: 14, paddingVertical: 9, fontFamily: JP_SERIF_FONT },
  searchClear: { color: C.sub, fontSize: 18, paddingHorizontal: 2 },
  // シリーズを選ぶ 1 行（「すべてのシリーズ ▾」　n シリーズ）
  seriesPick: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 6,
    paddingHorizontal: 2,
  },
  seriesPickName: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  seriesPickText: { color: C.text, fontSize: 15, letterSpacing: 0.9, fontFamily: JP_SERIF_FONT, flexShrink: 1 },
  seriesPickChevron: { color: C.sub, fontSize: 11 },
  seriesPickCount: { color: 'rgba(236,238,247,0.56)', fontSize: 12, letterSpacing: 0.7, fontFamily: NUM_FONT },
  // 「すべて」の中身。見出しを横いっぱいに敷くため、左右の余白は行と見出しの側で持つ
  allPages: { paddingTop: PAD_TOP, paddingBottom: PAD_BOTTOM },
  allFilter: { paddingHorizontal: PAD_X },
  allRow: { flexDirection: 'row', gap: COL_GAP, paddingHorizontal: PAD_X },
  // シリーズの見出し（上に留まる）。押すと閉じる／開く
  secHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: PAD_X,
    paddingTop: 12,
    paddingBottom: 10,
    marginBottom: 6,
    backgroundColor: 'rgba(10,17,52,0.96)', // PLAYLIST_BACKGROUND（#0A1134）と同じ色
  },
  secHeadName: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  secChevron: { color: C.sub, fontSize: 11 },
  secChevronClosed: { transform: [{ rotate: '-90deg' }] },
  secName: { color: C.text, fontSize: 14, letterSpacing: 1.4, fontFamily: JP_SERIF_FONT, flexShrink: 1 },
  secCount: { color: 'rgba(236,238,247,0.56)', fontSize: 12, letterSpacing: 0.7, fontFamily: NUM_FONT },
  secCountFull: { color: C.cyan },
  // シリーズを選ぶシート
  sheetDim: { flex: 1, backgroundColor: 'rgba(4,4,14,0.55)' },
  seriesSheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: NIGHT.surface,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    borderColor: 'rgba(160,176,230,0.16)',
    paddingBottom: 28,
  },
  sheetGrab: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(236,238,247,0.2)',
    alignSelf: 'center',
    marginTop: 8,
  },
  sheetHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingHorizontal: 24,
    paddingTop: 14,
    paddingBottom: 10,
  },
  sheetTitle: { color: C.text, fontSize: 15, letterSpacing: 1.8 },
  sheetCount: { color: 'rgba(236,238,247,0.56)', fontSize: 11, letterSpacing: 0.9 },
  sortRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 24, paddingBottom: 10 },
  sortChip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(236,238,247,0.18)',
  },
  sortChipOn: { borderColor: C.cyan, backgroundColor: 'rgba(96,206,224,0.10)' },
  sortChipText: { color: C.sub, fontSize: 12, letterSpacing: 0.6 },
  sortChipTextOn: { color: C.text },
  sheetList: { paddingBottom: 12 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 13, paddingHorizontal: 24 },
  sheetRowPressed: { backgroundColor: 'rgba(96,206,224,0.06)' },
  sheetDot: { width: 6, height: 6, borderRadius: 3, marginRight: 4 },
  sheetDotOn: { backgroundColor: C.cyan },
  sheetName: { flex: 1, color: C.sub, fontSize: 15, letterSpacing: 0.9, fontFamily: JP_SERIF_FONT },
  sheetNameOn: { color: C.text },
  sheetRowCount: { color: 'rgba(236,238,247,0.56)', fontSize: 12, fontFamily: NUM_FONT },
  sheetSep: { height: 1, backgroundColor: 'rgba(160,176,230,0.16)', marginVertical: 4, marginHorizontal: 24 },
  noMatch: { alignItems: 'center', paddingVertical: 36, gap: 12 },
  noMatchText: { color: C.sub, fontSize: 13, fontFamily: JP_SERIF_FONT },
  noMatchClear: { color: C.cyan, fontSize: 13, letterSpacing: 0.6 },

  // .deck-pages: padding 24px 22px 78px ＋ 上端フェード22px
  pagesWrap: { flex: 1 },
  pages: {
    paddingTop: PAD_TOP,
    paddingHorizontal: PAD_X,
    paddingBottom: PAD_BOTTOM,
  },
  topFade: { position: 'absolute', left: 0, top: 0 },

  // .deck-slot.empty
  emptySlot: {
    borderRadius: TILE_RADIUS,
    backgroundColor: C.emptyBg,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: C.emptyBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // .slot-num（空スロット: 中央）
  slotNum: { fontSize: 11, letterSpacing: 2.2, color: C.slotNum, fontFamily: NUM_FONT }, // 通し番号＝数字表記
  // .deck-slot.filled .slot-num（所有: 上6px・opacity.65）
  filledNum: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 6,
    textAlign: 'center',
    fontSize: 11,
    letterSpacing: 2.2,
    color: C.filledNum,
    fontFamily: NUM_FONT, // 通し番号＝数字表記
    opacity: 0.65,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },

  // ウィッシュ（.wl-slot / .wl-go / .wl-name / .wl-btn）
  wishSlot: { borderRadius: WISH_RADIUS, overflow: 'hidden', position: 'relative' },
  wishGo: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 40,
    paddingHorizontal: 12,
    paddingBottom: 12,
  },
  // .wl-name: 12px / 字間.05em / #ECEEF7 / 明朝体
  wishName: { fontSize: 12, letterSpacing: 0.6, color: C.text, fontFamily: JP_SERIF_FONT },
  // 通し番号。マイコレの filledNum（上6px・11px・字間2.2・opacity.65）に揃える
  wishSerial: {
    position: 'absolute',
    left: 10,
    top: 11,
    fontSize: 11,
    letterSpacing: 2.2,
    color: C.filledNum,
    fontFamily: NUM_FONT,
    opacity: 0.65,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  // ★（ウィッシュリストから外す）。タップ域は 32×32、アイコンは 15px
  wishStar: {
    position: 'absolute',
    top: 3,
    right: 3,
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // 購入ボタンはタイルの外・全幅（v98 はアート上に重ねていた）
  // 押しやすさのため高さ 36 以上（以前は約 28・9.5px で小さかった）
  wishBtn: {
    marginTop: 8,
    minHeight: 36,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: C.wishBtnBorder,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wishBtnLabel: { fontSize: 11, letterSpacing: 1.1, color: C.cyan },
  // 試聴／購入の横並び。ボタン2つで幅を割るので gap は列間より詰める
  wishActs: { flexDirection: 'row', gap: 6 },
  wishActBtn: { flex: 1, paddingHorizontal: 4 },
  // 試聴中は枠を強めて「いま鳴っている」を示す（色は変えない＝シアン一本のまま）
  wishBtnOn: { borderColor: C.cyan, backgroundColor: 'rgba(96,206,224,0.12)' },
  // 購入だけ地を敷いて主従をつける（参照 .wbtn.solid 相当の軽い版）
  wishBuyBtn: { backgroundColor: 'rgba(96,206,224,0.14)' },
  wishBuyLabel: { color: C.text },

  // 「すべて」の板・ウィッシュ状態の枠（参照 .slot.wish）
  boardWish: {
    borderRadius: TILE_RADIUS,
    overflow: 'hidden',
    backgroundColor: '#05040c', // アートを opacity .52 で沈めるための黒地
  },
  // inset 0 0 0 1px rgba(96,206,224,.5)
  boardWishEdge: {
    position: 'absolute' as const,
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    borderRadius: TILE_RADIUS,
    borderWidth: 1,
    borderColor: 'rgba(96,206,224,0.5)',
  },
  boardWishNum: { color: C.cyan, opacity: 0.85 },
  // ウィッシュに置いていない未所有枠（boardWish と同じ薄暗い表示を、シアンの
  // 縁＝「ウィッシュリスト登録済み」の意味を持たせずに使うための中立色版）
  boardDimEdge: { borderColor: C.imgRing },
  boardDimNum: { color: C.filledNum, opacity: 0.75 },
  boardWishStar: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // 作品が立ち上がる（参照 .work）。盤・ウィッシュのどちらの枠からも開く
  work: {
    position: 'absolute' as const,
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 14,
    // 暗幕。この上に workBgImage（ぼかしたアート）を重ねて下地を作る。
    // PlayerScreen のベールも同じ二層構成（暗い下地＋blurRadius 40 のアート .18）。
    backgroundColor: 'rgba(6,5,16,0.93)',
    alignItems: 'center',
    paddingHorizontal: 22,
    paddingBottom: 12,
  },
  // 作品詳細が開いている間だけ見出し・タブを消す（レイアウトは動かさない）
  hiddenWhileWork: { opacity: 0 },
  // ぼかしたアートの下地（PlayerScreen の veilBgImage と同値の .18）
  workBgImage: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, opacity: 0.18 },
  // zIndex はカードより手前に置くため。RN は後ろの兄弟が上に描かれるので、
  // これが無いとフリップした裏面が「戻る」の上に被って押せなくなる。
  workBack: { alignSelf: 'flex-start', zIndex: 2 },
  // 戻る（左）と試聴の EQ（右）の行。カードより手前に置く
  workTop: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 2,
  },
  // カードの右下の角に★の中心を合わせる
  workBead: { position: 'absolute', right: -BEAD_HIT / 2, bottom: -BEAD_HIT / 2 },
  // 番号・曲名の塊。カードの真下に 20px あけて置く（高さは WORK_INFO_H の内訳）
  workInfo: { marginTop: WORK_INFO_GAP, alignItems: 'center', alignSelf: 'stretch' },
  workBuy: { marginTop: 20, height: 40, alignItems: 'center', justifyContent: 'center' },
  // 他画面の「戻る」導線（PlayerScreen の navText 等）と書体を揃えて明朝に。
  // 字間は指示により今までの 0.6 より狭く 0.2 へ
  // 字組はカードを眺める画面（PlayerScreen の navText）と同じ 13px・字間 0.5
  workBackLabel: { color: C.back, fontSize: 13, letterSpacing: 0.5, fontFamily: JP_SERIF_FONT },
  // 参照 .wcard 164x246（枠幅380基準 = 43%）。実寸は workCardW/H で渡す。
  // borderRadius / overflow は付けない — 角丸はカード自身（CardGL）が持っており、
  // ここでクリップすると裏面の拡大分と落影が切れる。
  // PlayerScreen の cardArea と同じ「残りを全部使って中央寄せ」。
  // overflow:hidden は付けない — CardGL の Canvas はカード実寸より外へ描く。
  workCardArea: { flex: 1, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  // カード＋番号・曲名・ボタン・一行の塊（この塊ごと workCardArea の中央へ）
  workGroup: { alignItems: 'center', alignSelf: 'stretch' },
  workNo: { height: 16, lineHeight: 16, fontSize: 11, letterSpacing: 2.2, color: C.sub, fontFamily: NUM_FONT },
  workTitle: {
    marginTop: 6,
    height: 28,
    lineHeight: 28,
    maxWidth: '100%',
    fontSize: 21,
    letterSpacing: 1.26,
    color: C.text,
    fontFamily: JP_SERIF_FONT,
  },
  workActs: { flexDirection: 'row', gap: 9, alignItems: 'center', marginTop: 26 },
  workBtn: {
    paddingVertical: 11,
    paddingHorizontal: 20,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(96,206,224,0.4)',
  },
  workBtnLabel: { fontSize: 10.5, letterSpacing: 1.26, color: C.cyan },
  workBtnSolid: { backgroundColor: C.cyan, borderColor: C.cyan },
  workBtnSolidLabel: { color: '#06121a' },
  // 角丸正方形（従来は円形だった。2026-09-21 指示: 同じ行の試聴ボタン
  // （workBtn）と同じ角の丸さ・大きさに揃える）。
  workStar: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(96,206,224,0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // 以前は 9.5px・#5a6088 で、暗幕の上では読みにくかった
  workShelf: { marginTop: 12, height: 16, lineHeight: 16, fontSize: 11, letterSpacing: 0.9, color: C.sub },

  // ウィッシュリストの見出し（集める行 ＋ 移動の一行）
  wishHeader: { marginBottom: 14, gap: 8 },
  wishMoved: { fontSize: 10.5, letterSpacing: 0.84, color: C.cyan, fontFamily: JP_SERIF_FONT },

  // 空状態
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 16 },
  emptyTitle: { color: C.text, fontSize: 17, letterSpacing: 0.5 },
  emptyBody: { color: C.sub, fontSize: 13, textAlign: 'center', lineHeight: 20 },
  discoverBtn: {
    marginTop: 16,
    paddingVertical: 12,
    paddingHorizontal: 32,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(96,206,224,0.38)',
  },
  discoverLabel: { color: C.text, fontSize: 14, letterSpacing: 0.5 },
});

export default CollectionScreen;
