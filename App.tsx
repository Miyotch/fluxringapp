/**
 * App.tsx — FLUX RING ナビゲーションシェル
 * ------------------------------------------------------------------
 * CLAUDE.md の画面遷移図に沿った軽量な state ベースナビゲーション。
 * （react-navigation を入れずに最小構成で全画面を結線。実装が固まったら
 *   react-navigation / expo-router に移行する。）
 *
 * 遷移:
 *   onboarding → auth → [タブ群: discover/collection/vip/media/settings]
 *   discover → story / player / 購入トランジション
 *   settings → artist（三階層）/ notifications
 *
 * フッターは player / story / onboarding / auth では非表示。
 *
 * 旧・部品デモは screens/ComponentGallery.tsx に退避（__DEV_GALLERY__ で切替可）。
 */

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { View, StyleSheet, Animated, Easing } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { configureAudioMode } from './lib/audio';
import { loadNumTypeface, loadCardTypefaces } from './lib/skiaFonts';
import { LanguageProvider, useT } from './lib/i18n';
import { onUserChanged, deleteAccount, signOut, restoreSession } from './lib/firebaseAuth';
import { usePurchaseFlow } from './lib/usePurchaseFlow';
import { useTracks } from './lib/useTracks';
import { useArtists } from './lib/useArtists';
import { useSeries } from './lib/useSeries';
import { useUserProfileSync } from './lib/useUserProfileSync';
import { useArticles } from './lib/useArticles';
import { useWishlist } from './lib/useWishlist';
import { usePlaylists } from './lib/usePlaylists';
import { PlaybackProvider, usePlayback } from './lib/playback';
import { NowPlayingBar, NowPlayingFull } from './components/NowPlayingBar';
import { ViewerTransition } from './components/ViewerTransition';
import { AddToPlaylistSheet, type AddTarget } from './components/AddToPlaylistSheet';
import type { CardOrigin } from './components/CardAfterimage';
import { ToastHost, showToast } from './lib/toast';
import { useHardwareBack } from './lib/useHardwareBack';
import { shuffle } from './lib/shuffle';
import { prefetchArtwork } from './constants/artwork';
import { prefetchArt } from './lib/artPrefetch';
import { ANIM, HOME_INTRO } from './constants/design-tokens';

import { Footer, TabKey } from './components/Footer';
import { PLAYLIST_BACKGROUND } from './components/PlaylistBackdrop';
import { IntroPreview, LaunchFlow, LaunchScreen } from './screens/LaunchFlow';
import { TermsConsentDialog } from './components/TermsConsentDialog';
import { useTermsConsentGate } from './lib/termsConsent';
import { DiscoverScreen, isTrackOnSale, orderHomeTracks } from './screens/DiscoverScreen';
import { CollectionScreen, CollectionItem } from './screens/CollectionScreen';
import { MediaScreen } from './screens/MediaScreen';
import { SettingsScreen, SettingsKey } from './screens/SettingsScreen';
import { BackgroundLayersScreen } from './screens/BackgroundLayersScreen';
import { LayoutAdjustScreen } from './screens/LayoutAdjustScreen';
import {
  AccountScreen,
  RestoreScreen,
  LanguageScreen,
  SupportScreen,
  InfoScreen,
  DocumentScreen,
} from './screens/SettingsDetailScreens';
import { ArtistScreen, ArtistTrack } from './screens/ArtistScreen';
import type { StoryData } from './screens/StoryScreen';
import { StoryScreen } from './screens/StoryScreen';
import { PlayerScreen, PlayerTrack } from './screens/PlayerScreen';
import { ALL_OWNED } from './components/MyPlaylists';
import { VipScreen } from './screens/VipScreen';
import { useNotices } from './lib/useNotices';
// import { ComponentGallery } from './screens/ComponentGallery'; // 部品デモを見るとき有効化

import {
  STUB_VIP_CARDS,
} from './constants/stubData';

const COLOR_BG = '#171430';

// アプリのフェーズ（launch = 起動フロー / app = 本体）
type Phase = 'launch' | 'app';
// フッタータブから開く主要画面
type TabScreen = TabKey;
// タブの上に重ねるモーダル的画面
type Overlay = 'story' | 'player' | 'artist' | null;

// 規約・PP への同意は端末ではなく Firestore（users/{uid}.termsConsent）に記録し、
// legal_docs の version と比べる（lib/termsConsent.ts）。以前の端末保存のキー
// 'fr.agreedTermsVersion' はもう読まない。
const KEY_ONBOARDED = 'fr.onboardingDone';

function AppInner() {
  const t = useT();
  // 画面の文字の書体はアプリに埋め込み済み（app.json の expo-font）。Skia で描く調律陣と
  // カード裏の刻印だけは、同じ ttf を SkTypeface として読み込み終わるまで待つ。
  const [skiaFontReady, setSkiaFontReady] = useState(false);
  const [phase, setPhase] = useState<Phase>('launch');
  // launch → app への切り替え直後、背景（NebulaBand等）だけ先に出て
  // カードなどが遅れて急に現れる段差を隠すため、タブ画面全体を一度だけ
  // フェードインさせる（phase は 'launch'→'app' の一方向にしか変わらないので、
  // タブ切替のたびに再フェードすることはない）。
  // ※ react-native-reanimated（useSharedValue/withTiming）ではなく、あえて
  //   React Native 本体の Animated を使う。アプリのルートである App.tsx で
  //   起動直後にワークレットのシリアライズ（worklets::SerializableJSRef 等）
  //   が走るタイミングと、LaunchFlow のアンマウント〜タブ群の大量マウントが
  //   重なる瞬間が一致しており、実機のTestFlightクラッシュ（SIGABRT / JS の
  //   fatal exception が RCTFatal 経由で abort）がこの重なりで再現していた。
  //   Animated は JSI ワークレットを経由しないため、この経路のクラッシュを避けられる。
  const appFade = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (phase === 'app') {
      Animated.timing(appFade, {
        toValue: 1,
        duration: 450,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start();
    }
  }, [phase, appFade]);

  // ホームの intro（暗転から段階的に灯す）は起動後の最初のマウントだけ走らせる。
  // タブを移動して戻る／再生画面から戻る、といった再マウントでは走らせない。
  const [homeIntroPending, setHomeIntroPending] = useState(true);

  // フッターはホームが灯り終わる頃に最後に出す。ホームの各層が順に灯っている間に
  // フッターだけ最初から居ると、静かに立ち上がる流れがそこで途切れて見える。
  // 起動直後の 1 回だけ（phase は launch→app の一方向。サインアウトで launch へ
  // 戻したときは restartLaunch が 0 に戻す）。
  const footerFade = useRef(new Animated.Value(0)).current;
  // ホームでは透明フッターを画面へかぶせる。その高さ（セーフエリア込み）を測って
  // DiscoverScreen へ渡し、カードと下部クロームの位置を従来のままに保つ。
  const [footerH, setFooterH] = useState(0);
  useEffect(() => {
    if (phase !== 'app') return;
    Animated.timing(footerFade, {
      toValue: 1,
      duration: ANIM.footerEnterMs,
      delay: HOME_INTRO.footerDelayMs,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [phase, footerFade]);
  // launch 後に見せる画面。null=判定中（セッション/オンボ済みを確定するまで）
  const [launchScreen, setLaunchScreen] = useState<LaunchScreen | null>(null);
  const [tab, setTab] = useState<TabScreen>('home');
  /** ホームだけフッターを透明にして画面へかぶせる（星空が裏まで続く） */
  const homeFooterFloats = tab === 'home';
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [vipUnlocked, setVipUnlocked] = useState(false);
  // 設定の末端画面（account/restore/language/support/thanks/terms/privacy/tokushoho）
  const [settingsDetail, setSettingsDetail] = useState<SettingsKey | null>(null);
  // 「はじめての方へ」を開いたときに曲が流れていたか（流れていればホワイトノイズを鳴らさない）
  const [introSilent, setIntroSilent] = useState(false);

  // 音はアプリ全体の再生の中枢（lib/playback.tsx）が持つ（0.2.0 第 2 段階）。
  // 再生の操作は再生バナーだけ（2026-09-25 岡さん案）。カードを眺める画面は
  // 「どのリストの、どのカードから見るか」だけを持つ。
  const playback = usePlayback();
  /**
   * カードを眺める画面で見るもの。ids＝見る並び（開いたリストの曲順）、startId＝最初の
   * カード。key は同じ画面のまま別の並びを開き直すとき（再生バナーを押したとき）に
   * 作り直すため
   */
  // source = 眺めている並びのリストの目印（マイリストのリスト id など）。「この曲を再生」で
  // この並びを流したとき、そのリストのチップが明滅する
  const [viewer, setViewer] = useState<{
    ids: string[];
    startId: string;
    key: number;
    source: string | null;
    /** 押したリストの札の位置（開く・閉じる動きの起点）。再生バナーから開いたときは無し */
    origin?: CardOrigin;
  } | null>(
    null,
  );
  // 「プレイリストに追加」のシートの対象（2026-10-13）
  const [addTarget, setAddTarget] = useState<AddTarget | null>(null);
  // 再生バナーの高さ（HOME で購入ボタンを逃がす量）
  const [bannerH, setBannerH] = useState(0);
  // 再生バナーを下に払って隠した（2026-10-19）。音は止めない。次に何かを流し始めて
  // キューが替わったらまた出す（曲送り・自動で次の曲へは出さない）
  const [bannerHidden, setBannerHidden] = useState(false);
  useEffect(() => setBannerHidden(false), [playback.queue]);
  const bannerShown = !!playback.current && !bannerHidden;
  // カードを眺める画面をどのタブから開いたか（「戻る」の戻り先）
  const [playerReturnTab, setPlayerReturnTab] = useState<'home' | 'collection'>('collection');
  // ホーム（ディスカバー）で最初に表示するカード id（ウィッシュから飛んできたとき用）
  const [homeFocusId, setHomeFocusId] = useState<string | null>(null);
  // ホームで最後に中央にいたカード。ほかのタブ・再生画面から戻ったとき、1 枚目に
  // 戻さずここから再開する（ホームはタブを移るたびに作り直すため、App が覚える）。
  // アプリを起動し直したときは null ＝これまでどおり 1 枚目から
  const homeLastIdRef = useRef<string | null>(null);
  const rememberHomeCard = useCallback((id: string) => {
    homeLastIdRef.current = id;
  }, []);
  // Artistのご紹介で最初に開くプロフィールの artistId（カード裏面の作家名
  // タップなど、作家一覧を経由しない遷移用）。null なら①作家一覧から開始。
  const [artistFocusId, setArtistFocusId] = useState<string | null>(null);
  // 作家画面をカード裏面から開いたか。true のときは「戻る」でも設定タブへは
  // 飛ばさず、いたタブのままオーバーレイを閉じるだけにする。
  const [artistOpenedFromCard, setArtistOpenedFromCard] = useState(false);
  /**
   * 開いているストーリー（作家の楽曲一覧でカードをタップしたとき）。
   * 以前は常に固定のスタブ（STUB_STORY・曲名「冬明け」・作家「岡 ナオキ」・
   * 432Hz 等）を出していて、どの曲を押しても同じ内容だった（2026-09-25 実機報告）。
   */
  const [storyTrackId, setStoryTrackId] = useState<string | null>(null);

  // アプリ内課金と所有権。アプリ全体で1つだけ持つ（ストア接続・購入イベントの
  // 購読・未完了トランザクションの引き取りが二重に走らないようにするため）。
  const { controller: purchase, ownedIds, restore } = usePurchaseFlow();

  // Firebase Authentication ⇔ Firestore users/{uid} の同期。
  // 新規登録・ログイン・セッション復元のたびに Auth 側のプロフィールを
  // users/{uid} へ書き込む（従来はどこにも書いておらず連動していなかった）。
  useUserProfileSync();

  // ウィッシュリスト。ホームの★とコレクションのウィッシュリストは同じ1つの集合を見る。
  // ここに一本化するまでは DiscoverScreen のローカル state に閉じていて、
  // 星を押してもウィッシュリストに入らず、画面を離れれば消えていた。
  const wishlist = useWishlist();

  // お気に入り。ウィッシュリストとは別の集合で、所有済みの曲にも付けられる
  // （再生画面の★。2026-09-20 指示）。

  // マイプレイリスト（スロット 2 以降）。スロット 1（所有曲すべて）は所有から作る
  // ので、ここでは持たない（2026-09-24）。
  const playlists = usePlaylists();

  // HOME のカードの★でウィッシュリストに入れたとき、光の粒がフッターの
  // プレイリストタブに着いた回数。増えるたびにタブが一度脈打つ。
  const [wishPulse, setWishPulse] = useState(0);
  const bumpWishPulse = useCallback(() => setWishPulse((n) => n + 1), []);

  // ホームの楽曲一覧 = Firestore の tracks コレクションのみ（CMS経由で追加され、
  // 試聴・購入後のフル音源URLも自身のドキュメントに持つ）。同梱の STUB_TRACKS
  // （v98_FIX ハンドオフの初期5作品）はもう画面に出さない——表示する楽曲・
  // カードはすべて tracks コレクションを参照する。
  // back.serial（通し番号）が無い曲には、並び順で連番を振る。
  const firestoreTracks = useTracks();
  // シリーズ（アルバム）。作家の楽曲一覧をシリーズごとに分けて見せる（2026-09-30）。
  // カード裏面の「ー series ー」にも、曲が入っているシリーズ名を渡す
  const series = useSeries();
  const discoverTracks = useMemo(
    () =>
      firestoreTracks.map((t, i) => ({
        ...t,
        back: t.back && {
          ...t.back,
          serial: t.back.serial ?? `No. ${String(i + 1).padStart(3, '0')}`,
          series: series.find((s) => s.id === t.seriesId || s.trackIds.includes(t.id))?.name,
        },
      })),
    [firestoreTracks, series],
  );

  // メディア画面の記事一覧。Firestore の article コレクションから
  // 公開日時（date）の降順・10件ずつページングで取得
  const articleFeed = useArticles();

  // メディア「あなた宛」のお知らせ。管理画面「お知らせ」（Firestore の notifications）から読む。
  // 未読が1件でもあれば、フッターのメディアタブへ赤バッジを出し、開いて読むと消える。
  const { notices, hasUnread: hasUnreadNotices, markRead: markNoticeRead } = useNotices();

  // 利用規約・プライバシーポリシーの再同意（既存ユーザー）。アプリ本体に入っている
  // あいだだけ判定し、必要な版に同意していなければダイアログを重ねる。
  // 起動時はもちろん、開いたまま管理画面で version が上がったときもその場で出る。
  const termsGate = useTermsConsentGate(phase === 'app');

  // カード裏面の作家名タップ → 作家一覧を経由せず、その作家のプロフィールへ
  // 直接開く（2026-09-19 指示）。
  const openArtistFromCard = useCallback((artistId: string) => {
    setArtistFocusId(artistId);
    setArtistOpenedFromCard(true);
    setOverlay('artist');
  }, []);
  const openStory = useCallback((trackId: string, artistId: string) => {
    setStoryTrackId(trackId);
    setArtistFocusId(artistId); // ストーリーの「Artist」からこの作家へ正しく戻るため
    setOverlay('story');
  }, []);
  // 所有集合。Firestore（購入で増えたぶん）が正。
  const ownedTrackIds = useMemo(() => new Set<string>(ownedIds), [ownedIds]);

  // ホーム（ディスカバー）に出す楽曲 = 販売期間内（sale.type==='always'、または
  // 'limited' で startAt〜endAt の範囲内）のものだけに絞る。ただし既に所有している
  // 曲は販売期間を過ぎていてもホームから消さない（買った作品が急に見えなくなるのを防ぐ）。
  // コレクション側（ownedItems/wishlistItems/allWorkItems/playerTracks）は
  // discoverTracks をそのまま使う＝販売期間に関わらずカタログ全体を扱う。
  //
  // 作品画像（artworkUrl）が空の曲はホームに出さない（2026-09-15 代表決定）。
  // 登録途中の曲（例: 日没）が混ざると、隣の札が黒い半透明の板になり、中央には
  // 前の札の絵が残り、起動直後は灰色の無地になっていた。画像が登録されれば自動で並ぶ。
  //
  // 表示順（2026-09-21 指示。tracks/{id}.homeOrderMode / homeOrder）:
  //   1. homeOrderMode==='fixed'（既定）の曲を homeOrder 昇順で先に並べる
  //      （0/未設定は固定の中で末尾）。
  //   2. homeOrderMode==='random' の曲は、そのあとにランダムな順で並べる。
  // ランダムの並びは「対象の曲集合」が変わらない限り作り直さない（ref で
  // キャッシュ）。毎レンダーでシャッフルし直すと、購入や在庫の非関係な
  // 更新のたびにスワイプ中のカードが入れ替わって見えてしまうため。
  const randomOrderRef = useRef<{ key: string; ids: string[] }>({ key: '', ids: [] });
  const homeTracks = useMemo(() => {
    // homeVisible===false（管理画面の「アプリのホームに出す」を「出さない」にした曲）は、
    // 所有していてもホームに出さない（2026-09-30）。プレイリスト・作家の楽曲一覧には出る。
    const eligible = discoverTracks.filter(
      (t) =>
        t.homeVisible !== false &&
        !!t.artworkUrl &&
        (isTrackOnSale(t) || ownedTrackIds.has(t.id)),
    );
    const randomIds = eligible
      .filter((t) => t.homeOrderMode === 'random')
      .map((t) => t.id)
      .sort();
    const key = randomIds.join(',');
    if (randomOrderRef.current.key !== key) {
      randomOrderRef.current = { key, ids: shuffle(randomIds) };
    }
    return orderHomeTracks(eligible, randomOrderRef.current.ids);
  }, [discoverTracks, ownedTrackIds]);

  // コレクション（マイコレ）。作品データは discoverTracks（tracks コレクション）
  // の全曲から所有ぶんを引く。
  const ownedItems = useMemo<CollectionItem[]>(
    () =>
      discoverTracks
        .filter((tr) => ownedTrackIds.has(tr.id))
        .map((tr) => ({
          id: tr.id,
          title: tr.title,
          artworkUrl: tr.artworkUrl,
          owned: true,
          audioKey: tr.audioKey,
          serialNo: tr.back?.serial,
          subtitle: tr.subtitle,
          previewUrl: tr.previewUrl,
          glowColor: tr.glowColor,
          glowColor2: tr.glowColor2,
          back: tr.back,
        })),
    [discoverTracks, ownedTrackIds],
  );

  // 作品の絵の先読み。曲の一覧が届いた時点（起動画面の裏）で始める。以前は HOME を
  // 開いてから始めていたので、初回起動ではカードが真っ黒のまま灯っていた（2026-09-26）。
  // 先に要る順: HOME の最初の数枚 → 所有曲（マイリスト）→ HOME の残り → ほか全部
  useEffect(() => {
    prefetchArt([
      ...homeTracks.slice(0, 3).map((t) => t.artworkUrl),
      ...ownedItems.map((t) => t.artworkUrl),
      ...homeTracks.map((t) => t.artworkUrl),
      ...discoverTracks.map((t) => t.artworkUrl),
    ]);
  }, [homeTracks, ownedItems, discoverTracks]);

  // 再生画面が扱うトラック一覧（＝マイコレの並び順）。曲送り／戻しはこの並びを辿る。
  // カード裏面（アルミ刻印）にホームと同じ内容を出すため、CollectionItem
  // （表示専用・裏面情報を持たない）ではなく discoverTracks（Firestore の
  // tracks）から直接引く。
  const playerTracks = useMemo<PlayerTrack[]>(
    () =>
      discoverTracks.filter((tr) => ownedTrackIds.has(tr.id)).map((tr) => ({
        id: tr.id,
        title: tr.title,
        subtitle: tr.subtitle,
        artworkUrl: tr.artworkUrl,
        audioKey: tr.audioKey,
        durationSec: 220,
        glowColor: tr.glowColor,
        glowColor2: tr.glowColor2,
        serial: tr.back?.serial,
        story: tr.back?.story,
        tuning: tr.back?.tuning,
        frequencies: tr.back?.frequencies,
        artist: tr.back?.artist,
        series: tr.back?.series,
        artistName: tr.artistName || undefined,
        useCases: tr.back?.useCases,
      })),
    [discoverTracks, ownedTrackIds],
  );
  // 所有曲すべての再生順＝シリアル番号順（マイプレイリストのスロット 1 と同じ）。
  // HOME の「再生」・作品詳細の「再生する」・タイルから流すときのキュー。
  const ownedQueue = useMemo<PlayerTrack[]>(() => {
    const serialNum = (t: PlayerTrack) => {
      const d = t.serial?.replace(/[^0-9]/g, '');
      return d ? Number(d) : Number.POSITIVE_INFINITY;
    };
    return [...playerTracks].sort((a, b) => serialNum(a) - serialNum(b));
  }, [playerTracks]);
  // 編集対象の表示タブによらず、再生元のプレイリストを最新の曲順に保つ。
  // 読み込み中の所有データで既存の曲を落とさないよう、再生キューも参照する。
  const { source: playbackSource, syncQueue } = playback;
  useEffect(() => {
    if (!playlists.ready || !playbackSource) return;
    const list = playlists.lists.find((p) => p.id === playbackSource);
    if (!list) return;
    const byId = new Map(playback.queue.map((track) => [track.id, track]));
    playerTracks.forEach((track) => byId.set(track.id, track));
    const tracks = list.trackIds.map((id) => byId.get(id)).filter((track): track is PlayerTrack => !!track);
    syncQueue(tracks, list.id);
  }, [playlists.ready, playlists.lists, playbackSource, playback.queue, playerTracks, syncQueue]);
  // カードを眺める画面の並び（所有曲と、いま流している並びから引く）
  const viewerTracks = useMemo<PlayerTrack[]>(() => {
    if (!viewer) return [];
    const byId = new Map<string, PlayerTrack>();
    playerTracks.forEach((x) => byId.set(x.id, x));
    playback.queue.forEach((x) => byId.set(x.id, x));
    return viewer.ids.map((id) => byId.get(id)).filter((x): x is PlayerTrack => !!x);
  }, [viewer, playerTracks, playback.queue]);
  /** カードを眺める画面を開く */
  const openViewer = useCallback(
    (
      ids: string[],
      startId: string,
      returnTab: 'home' | 'collection',
      source: string | null = null,
      origin?: CardOrigin,
    ) => {
      setViewer({ ids, startId, key: Date.now(), source, origin });
      setPlayerReturnTab(returnTab);
      setOverlay('player');
    },
    [],
  );
  // 試聴で流していた曲を買ったら、その場で全編に切り替える
  useEffect(
    () => purchase.onSuccess((trackId) => playback.markOwned(trackId)),
    [purchase, playback.markOwned],
  );
  /** 所有曲すべてをシリアル番号順で、その曲から流す */
  const playOwnedFrom = useCallback(
    (id: string) => playback.playQueue(ownedQueue, id, ALL_OWNED),
    [playback, ownedQueue],
  );
  /**
   * 再生バナーを押した → 流している並びのカードを、流れている曲から眺める。
   * カードを眺める画面の中で押したときも、流れている曲のカードへ開き直す
   */
  const openPlayerFromBanner = useCallback(() => {
    const cur = playback.current;
    if (!cur) return;
    openViewer(
      playback.queue.map((x) => x.id),
      cur.id,
      overlay === 'player' ? playerReturnTab : tab === 'collection' ? 'collection' : 'home',
      playback.source,
    );
  }, [playback, openViewer, overlay, playerReturnTab, tab]);

  // ウィッシュリストに並べる作品。★を付けた未所有ぶんを、全作品の並び（＝通し番号順）で引く。
  //   ・追加順に積まないのは、ウィッシュリストを「連作のどこが欠けているか」が見える場に
  //     したいため。マイコレの 21枠グリッドと同じ番号軸で読める。
  //   ・所有済みは外す（買った作品がウィッシュリストに残り続けないように）
  const wishlistItems = useMemo<CollectionItem[]>(
    () =>
      discoverTracks
        .filter((tr) => wishlist.ids.has(tr.id) && !ownedTrackIds.has(tr.id))
        .map((tr) => ({
          id: tr.id,
          title: tr.title,
          artworkUrl: tr.artworkUrl,
          owned: false,
          audioKey: tr.audioKey,
          serialNo: tr.back?.serial,
          subtitle: tr.subtitle,
          previewUrl: tr.previewUrl,
          glowColor: tr.glowColor,
          glowColor2: tr.glowColor2,
          back: tr.back,
          priceJpy: tr.priceJpy,
        })),
    [discoverTracks, wishlist.ids, ownedTrackIds],
  );

  // コレクション「すべて」の板に並べる全作品。連作の定位置＝この並び（通し番号順）。
  // 所有／ウィッシュ／未所有の3状態は CollectionScreen が owned と wishlistIds から決める。
  const allWorkItems = useMemo<CollectionItem[]>(
    () =>
      discoverTracks.map((tr) => ({
        id: tr.id,
        title: tr.title,
        artworkUrl: tr.artworkUrl,
        owned: ownedTrackIds.has(tr.id),
        audioKey: tr.audioKey,
        serialNo: tr.back?.serial,
        subtitle: tr.subtitle,
        previewUrl: tr.previewUrl,
        glowColor: tr.glowColor,
        glowColor2: tr.glowColor2,
        back: tr.back,
        priceJpy: tr.priceJpy,
      })),
    [discoverTracks, ownedTrackIds],
  );

  // 設定 →「Artistのご紹介」。Firestore の artists コレクションが正。
  const artists = useArtists();

  // 作家ごとの楽曲一覧（所有=明 / 未所有=影）。discoverTracks（Firestore の
  // tracks）を artistId で振り分ける。
  const tracksByArtist = useMemo(() => {
    const map: Record<string, ArtistTrack[]> = {};
    for (const tr of discoverTracks) {
      const artistId = tr.artistId;
      if (!artistId) continue;
      (map[artistId] ??= []).push({
        id: tr.id,
        title: tr.title,
        artworkUrl: tr.artworkUrl,
        owned: ownedTrackIds.has(tr.id),
        glowColor: tr.glowColor,
        glowColor2: tr.glowColor2,
        seriesId: tr.seriesId,
      });
    }
    return map;
  }, [discoverTracks, ownedTrackIds]);

  /**
   * ストーリー画面の中身。tracks コレクションの実データから組む
   * （調律素材は tuning・frequencies・materials をまとめて最大 8 個）。
   */
  const storyData = useMemo<StoryData | null>(() => {
    const tr = storyTrackId ? discoverTracks.find((t) => t.id === storyTrackId) : null;
    if (!tr) return null;
    const artist = tr.artistId ? artists.find((a) => a.id === tr.artistId) : undefined;
    const materials = [tr.back?.tuning, ...(tr.back?.frequencies ?? []), ...(tr.back?.materials ?? [])]
      .filter((m): m is string => !!m)
      .slice(0, 8);
    return {
      trackId: tr.id,
      artworkUrl: tr.artworkUrl,
      title: tr.title,
      story: tr.back?.story ?? tr.subtitle ?? '',
      materials,
      artistId: tr.artistId ?? '',
      artistName: artist?.name ?? tr.back?.artist ?? '',
      glowColor: tr.glowColor,
      glowColor2: tr.glowColor2,
    };
  }, [storyTrackId, discoverTracks, artists]);

  const goApp = useCallback(() => {
    // アプリへ入るときはオンボ済みとして記録（次回はログイン画面から）
    AsyncStorage.setItem(KEY_ONBOARDED, '1').catch(() => {});
    setPhase('app');
  }, []);

  // タブ切替時は必ずオーバーレイ／設定末端を閉じる
  // （複数パネルが重なって見える不具合の防止 = v86 対策）。
  // フッターからの通常のホーム遷移では、ウィッシュ由来のフォーカス指定は解除する。
  const changeTab = useCallback((next: TabScreen) => {
    setOverlay(null);
    setSettingsDetail(null);
    if (next === 'home') setHomeFocusId(null);
    setTab(next);
  }, []);

  // Android の「戻る」。開いている画面（設定の中・作品詳細など）は各画面が先に受ける。
  // ここへ来るのはタブの一番上にいるときで、ホームへ戻す。ホームではアプリを閉じる
  useHardwareBack(() => {
    if (phase !== 'app' || tab === 'home') return false;
    changeTab('home');
  });

  // 起動時に一度だけ音声モードを設定（サイレント時再生・バックグラウンド再生）
  useEffect(() => { configureAudioMode(); }, []);
  useEffect(() => { Promise.all([loadNumTypeface(), loadCardTypefaces()]).then(() => setSkiaFontReady(true)).catch(error => console.error("Card font loading failed", error)); }, []);

  // decideLaunch（下）から restartLaunch を呼ぶための橋。restartLaunch は decideLaunch を
  // 呼ぶので、依存を循環させないよう ref 経由にする。
  const restartLaunchRef = useRef<() => void>(() => {});

  // 起動時の分岐判定: セッション（永続復元を待つ）・オンボ済みから
  //   launchScreen（p0 / login / app）を決める。規約の同意はここでは見ない
  //   （新規は登録の入口のチェックボックス、既存はアプリ本体の上の TermsConsentDialog）。
  const decideLaunch = useCallback(async () => {
    setLaunchScreen(null);
    const onboarded = await AsyncStorage.getItem(KEY_ONBOARDED).catch(() => null);
    // 永続セッションの復元を待つ。通信が遅くて終わらないときは、端末に保存済みの
    // ログイン状態を信じて先へ進む（以前は 1.5 秒で未ログイン扱いにしていて、4G だと
    // ログイン済みでも毎回ログイン画面へ送られていた。lib/firebaseAuth.ts 参照）。
    const { signedIn: hasSession, provisional } = await restoreSession();
    if (provisional) {
      // 先へ進んだあとで Firebase が「無効なセッション」と返したら起動フローへ戻す
      const unsub = onUserChanged((u) => {
        setTimeout(() => { try { unsub(); } catch {} }, 0);
        if (!u) restartLaunchRef.current();
      });
    }
    const onboardedDone = onboarded === '1';

    if (hasSession) {
      setLaunchScreen('app');
    } else if (onboardedDone) {
      setLaunchScreen('login');
    } else {
      setLaunchScreen('p0');
    }
  }, []);

  useEffect(() => {
    decideLaunch();
  }, [decideLaunch]);

  // サインアウト／退会後: 起動フローへ戻す（再判定でログイン画面に落ちる）
  const restartLaunch = useCallback(() => {
    // ログアウトなどで起動フローへ戻るときは、流している曲も止める（所有曲は人に紐づく）
    playback.stop();
    setOverlay(null);
    setSettingsDetail(null);
    setTab('home');
    setPhase('launch');
    // 起動フローからやり直すので、ホームの intro とフッターの出方も初期状態へ戻す
    // （次にアプリへ入るときは、初回と同じように暗転から灯る）。
    setHomeIntroPending(true);
    appFade.setValue(0);
    footerFade.setValue(0);
    decideLaunch();
  }, [decideLaunch, appFade, footerFade, playback]);
  useEffect(() => {
    restartLaunchRef.current = restartLaunch;
  }, [restartLaunch]);

  // 同梱アートの展開（起動フローの裏で実行）。
  // downloadAsync で localUri（file://）を確定させ、Skia / GL テクスチャが
  // リリースビルドでも読めるようにする（Android の asset:// 対策）。
  useEffect(() => {
    prefetchArtwork();
  }, []);

  const signOutAndRestart = async () => {
    try { await signOut(); } catch {}
    restartLaunch();
  };

  // 画面の本体。どの分岐の上にも規約の再同意ダイアログを重ねるため、
  // ここで組んでから下の return で TermsConsentDialog と並べる。
  const renderScreen = (): React.ReactElement => {
  // ── フェーズ: 起動フロー（launch → p0（オンボーディング＋ログイン）/ login / app）──
  if (phase === 'launch') {
    // 判定中・フォント読込中は背景色のみ（すぐに決まる。決まったら LaunchFlow が splash を出す）
    if (!launchScreen || !skiaFontReady) return <View style={styles.launchRoot} />;
    return (
      <LaunchFlow
        initialScreen={launchScreen}
        onEnterApp={goApp}
        onCompleteSignup={() => {
          // 表示名・情景は将来 Firestore へ保存。いまはオンボ完了として記録しアプリへ。
          goApp();
        }}
      />
    );
  }

  // ── オーバーレイ（フッター非表示） ──
  // カードを眺める画面は、下のタブ画面を消さずに上へ重ねる（2026-10-13）。
  // 以前はここで画面を丸ごと差し替えていたので、戻るとプレイリストが作り直されて
  // 先頭（所有カード）へ戻り、行き来も一瞬で切り替わっていた。重ね方は ViewerTransition。
  const playerOpen = overlay === 'player' && !!viewer && viewerTracks.length > 0;
  const closeViewer = () => {
    // 開いたタブへ戻す。音は止めない（再生バナーで続く）
    setOverlay(null);
    setTab(playerReturnTab);
    setViewer(null);
  };
  const playerOverlay = playerOpen && viewer ? (
    <ViewerTransition key={viewer.key} origin={viewer.origin} onClosed={closeViewer}>
      {(close) => (
        <PlayerScreen
          tracks={viewerTracks}
          startId={viewer.startId}
          backLabel="‹ 戻る"
          onBackHome={close}
          // 詳細は「今の曲を味わう画面」なので、再生の操作を大きく出す（2026-10-13。
          // 以前は小さい再生バナーのままだった）
          // 何も流していないとき（起動直後にホームの「マイリスト」から開いた等）も、
          // 見ているカードの待ち受けでパネルを出す。出さないとカードが下へずれる（2026-10-20）
          footer={(shown) => (
            <NowPlayingFull
              onAddToPlaylist={setAddTarget}
              idle={{ track: shown, onPlay: () => playback.playQueue(viewerTracks, shown.id, viewer.source) }}
            />
          )}
          // 見ているカードが流れている曲でないときの「この曲を再生」。眺めている並びを
          // その曲から流す（2026-09-26 岡さん相談②）
          onPlayHere={(id) => playback.playQueue(viewerTracks, id, viewer.source)}
        />
      )}
    </ViewerTransition>
  ) : null;

  if (overlay === 'story' && storyData) {
    return (
      <StoryScreen
        data={storyData}
        onBack={() => {
          setOverlay(artistFocusId ? 'artist' : null);
          setStoryTrackId(null);
        }}
        onOpenArtist={(artistId) => {
          setArtistFocusId(artistId);
          setArtistOpenedFromCard(true); // 戻るは設定タブへ飛ばさず、元の場所のまま閉じる
          setOverlay('artist');
        }}
      />
    );
  }

  if (overlay === 'artist') {
    return (
      <ArtistScreen
        artists={artists}
        tracksByArtist={tracksByArtist}
        series={series}
        focusArtistId={artistFocusId}
        onBackToSettings={() => {
          setOverlay(null);
          // カード裏面から開いたときは、元居たタブのままオーバーレイを
          // 閉じるだけにする（設定タブへは飛ばさない）。
          if (!artistOpenedFromCard) setTab('settings');
          setArtistFocusId(null);
          setArtistOpenedFromCard(false);
        }}
        onOpenStory={openStory}
      />
    );
  }

  // ── 設定の末端画面（フッター非表示） ──
  // 「はじめての方へ」だけは設定画面の上に重ねる（消えるときに下の設定画面が現れる）
  const introOpen = settingsDetail === 'introduction';
  if (settingsDetail && !introOpen) {
    const back = () => setSettingsDetail(null);
    switch (settingsDetail) {
      case 'account':
        return (
          <AccountScreen
            onBack={back}
            onOpenRestore={() => setSettingsDetail('restore')}
            vipUnlocked={vipUnlocked}
            onDeleteAccount={async () => {
              // 退会: Firebase のアカウントを削除（未ログイン/スタブ時は no-op）→
              // 起動フローへ戻す（ログイン画面に落ちる）。失敗時は例外を投げて
              // AccountScreen 側で表示。
              await deleteAccount();
              restartLaunch();
            }}
          />
        );
      case 'restore':
        return <RestoreScreen onBack={back} onRestore={restore} />;
      case 'language':
        return <LanguageScreen onBack={back} />;
      case 'support':
        return <SupportScreen onBack={back} />;
      case 'info':
        return <InfoScreen onBack={back} />;
      case 'thanks':
        return <DocumentScreen kind="thanks" onBack={back} />;
      case 'terms':
        return <DocumentScreen kind="terms" onBack={back} />;
      case 'privacy':
        return <DocumentScreen kind="privacy" onBack={back} />;
      case 'tokushoho':
        return <DocumentScreen kind="tokushoho" onBack={back} />;
      case 'backgroundLayers':
        return <BackgroundLayersScreen onBack={back} />;
      case 'layoutAdjust':
        return <LayoutAdjustScreen onBack={back} />;
    }
  }

  // ── タブ群（フッター表示） ──
  // フェード中の下地: styles.root（#171430、アプリ本体の地色）は不透明度と
  // 一緒に透けるため、フェードの裏に何も置かないと透明→黒に見えてしまう
  // （opacity:0 の瞬間、後ろの素の黒が見える＝「一瞬暗くなる」の原因）。
  // LaunchFlow と同じ #0E0C20 の下地を常時（フェードとは無関係に）敷いておくと、
  // 透明なあいだは直前の LaunchFlow と同色に見え、不透明になるにつれて
  // #171430 へ自然に色が変わる継ぎ目のないクロスフェードになる。
  return (
    <View style={styles.appFadeBackdrop}>
      <Animated.View
        style={[styles.root, { opacity: appFade }]}
        accessibilityElementsHidden={introOpen}
        importantForAccessibility={introOpen ? 'no-hide-descendants' : 'auto'}
      >
        <View style={styles.body}>
          {/* HOME は 3D の描画が重いので、カードを眺める画面の下には残さない */}
          {tab === 'home' && !playerOpen && (
            <DiscoverScreen
              tracks={homeTracks}
              focusTrackId={homeFocusId ?? homeLastIdRef.current}
              onActiveTrackChange={rememberHomeCard}
              ownedIds={ownedTrackIds}
              wishlistIds={wishlist.ids}
              onToggleWishlist={wishlist.toggle}
              purchase={purchase}
              introOnMount={homeIntroPending}
              onIntroDone={() => setHomeIntroPending(false)}
              bottomInset={footerH}
              bannerInset={bannerShown ? bannerH : 0}
              onOpenArtist={openArtistFromCard}
              onWishAdded={bumpWishPulse}
              // 所有済みカードは HOME では再生しない。「マイリスト」ボタンで、マイリスト
              // （所有カード）のそのカードの詳細＝カードを眺める画面へ。音は変えない。
              // 「戻る」は来た HOME へ戻す（2026-09-25・10-19・10-20 岡さん指示）
              onOpenMyList={(id) => {
                if (ownedQueue.some((x) => x.id === id)) {
                  openViewer(ownedQueue.map((x) => x.id), id, 'home', ALL_OWNED);
                } else {
                  changeTab('collection');
                }
              }}
            />
          )}

          {tab === 'collection' && (
            <CollectionScreen
              owned={ownedItems}
              wishlist={wishlistItems}
              onRemoveWish={wishlist.remove}
              onToggleWish={wishlist.toggle}
              wishlistIds={wishlist.ids}
              allWorks={allWorkItems}
              purchase={purchase}
              playlists={playlists}
              onPlayList={(ids, startId, source) => {
                // 「このプレイリストを再生」（startId なし）→ その場で流れ始め、下に
                // 再生バナーが出る（Spotify と同じ。画面は移らない。2026-09-24）
                const byId = new Map(playerTracks.map((t) => [t.id, t]));
                const tracks = ids.map((id) => byId.get(id)).filter((t): t is PlayerTrack => !!t);
                if (!tracks.length) return;
                if (!startId) {
                  playback.playQueue(tracks, undefined, source);
                  return;
                }
                // カードを押した → カードを大きく眺める画面を開く（2026-09-25 岡さん案）。
                // 流れていないときだけ、このリストの並びでその曲から流し始める
                // （所有カードの「カードをタップして再生」）。流れているときは曲を
                // 変えない。再生の操作は再生バナーだけ
                if (!playback.isPlayingNow()) playback.playQueue(tracks, startId, source);
                openViewer(ids, startId, 'collection', source ?? null);
              }}
              onPlayFrom={(ids, startId, source) => {
                // リストの行・編集シートで曲を押した → 並びのまま、その曲から流す（はっきり
                // 押したので、流れていても切り替える）。画面は移らない（2026-09-26・10-13
                // Spotify と同じく、行を押したらすぐ鳴る）
                const byId = new Map(playerTracks.map((t) => [t.id, t]));
                const tracks = ids.map((id) => byId.get(id)).filter((t): t is PlayerTrack => !!t);
                if (tracks.length) playback.playQueue(tracks, startId, source);
              }}
              onViewCard={(ids, id, source, origin) => {
                // 行の右端のカードのアイコン → カードを眺める画面。再生は変えない。
                // 押した札の位置から大きくなって開く（2026-10-13）
                openViewer(ids, id, 'collection', source ?? null, origin);
              }}
              onAddToPlaylist={setAddTarget}
              onOpenTrack={(id) => {
                // 作品詳細の ▶（所有済み）→ 所有曲すべてをこの曲から流し、カードを
                // 眺める画面へ（▶ は「流す」をはっきり押したので、流れていても切り替える）
                if (playerTracks.some((tr) => tr.id === id)) {
                  playOwnedFrom(id);
                  openViewer(ownedQueue.map((x) => x.id), id, 'collection', ALL_OWNED);
                } else {
                  setOverlay('story');
                }
              }}
              onBuy={() => {
                // 購入が成立したときだけ呼ばれる。所有権は usePurchaseFlow が
                // 反映済みで、ウィッシュからは自動的に外れてマイコレへ移る。
                // ここで再生画面へ飛ばさないのは、コレクションに増えたことを
                // その場で見せるほうが購入体験として静かなため。
              }}
              onDiscover={() => setTab('home')}
            />
          )}

          {tab === 'vip' && (
            <VipScreen
              locked={!vipUnlocked}
              cards={STUB_VIP_CARDS}
              onSubmitCode={() => setVipUnlocked(true)}
            />
          )}

          {tab === 'media' && (
            <MediaScreen
              articles={articleFeed.articles}
              onLoadMoreArticles={articleFeed.loadMore}
              hasMoreArticles={articleFeed.hasMore}
              loadingMoreArticles={articleFeed.loading}
              notices={notices}
              onOpenNotice={markNoticeRead}
            />
          )}

          {tab === 'settings' && (
            <SettingsScreen
              onSelect={(key) => {
                if (key === 'artist') setOverlay('artist');
                else {
                  if (key === 'introduction') setIntroSilent(playback.isPlayingNow());
                  setSettingsDetail(key);
                }
              }}
              onSignOut={signOutAndRestart}
            />
          )}
        </View>

        {/* フッター（タブ群でのみ表示）。起動直後はホームが灯り終わる頃に遅れて出す。
            ホームだけは下地を消して画面へかぶせる＝星空がフッターの裏まで続く。
            かぶせるぶん DiscoverScreen の描画領域が画面いっぱいになるので、
            高さを測って bottomInset として渡し、カードの位置は元のままに保つ。 */}
        <Animated.View style={[{ opacity: footerFade }, homeFooterFloats && styles.footerFloat, tab === 'collection' && styles.footerOnPlaylist]}>
          {/* 再生バナー（0.2.0 第 2 段階）。何か流しているあいだ、どのタブでも
              フッターのすぐ上に出る。高さは HOME の購入ボタンを逃がす量に使う */}
          <NowPlayingBar
            onOpen={openPlayerFromBanner}
            hidden={bannerHidden}
            onHide={() => setBannerHidden(true)}
            onShow={() => setBannerHidden(false)}
            onLayout={(e) => {
              const h = e.nativeEvent.layout.height;
              setBannerH((prev) => (Math.abs(prev - h) < 0.5 ? prev : h));
            }}
          />
          <View
            onLayout={(e) => {
              const h = e.nativeEvent.layout.height;
              setFooterH((prev) => (Math.abs(prev - h) < 0.5 ? prev : h));
            }}
          >
          <Footer
            active={tab}
            onChange={changeTab}
            vipLocked={!vipUnlocked}
            transparent={homeFooterFloats}
            mediaUnread={hasUnreadNotices}
            pulseKey={wishPulse}
          />
          </View>
        </Animated.View>
        {playerOverlay}
      </Animated.View>
      {introOpen && <IntroPreview silent={introSilent} onClose={() => setSettingsDetail(null)} />}
      {/* 「プレイリストに追加」（リストの行の長押し・再生画面の＋から） */}
      <AddToPlaylistSheet
        target={addTarget}
        lists={playlists.lists}
        defaultName={t('playlist.defaultName', { n: playlists.lists.length + 1 })}
        onToggle={(listId, add) => {
          const list = playlists.lists.find((l) => l.id === listId);
          if (!list || !addTarget) return;
          const ids = add
            ? [...list.trackIds.filter((x) => x !== addTarget.id), addTarget.id]
            : list.trackIds.filter((x) => x !== addTarget.id);
          playlists.setTracks(listId, ids);
          showToast(
            t(add ? 'playlist.added' : 'playlist.removedFrom', { title: addTarget.title, name: list.name }),
          );
        }}
        onCreate={(name) => {
          if (!addTarget) return;
          playlists.create(name, [addTarget.id]);
          showToast(t('playlist.createdWith', { name, title: addTarget.title }));
          setAddTarget(null);
        }}
        onClose={() => setAddTarget(null)}
      />
      <ToastHost bottom={(playerOpen ? 220 : footerH + (bannerShown ? bannerH : 0)) + 12} />
    </View>
  );
  };

  return (
    <>
      {renderScreen()}
      {phase === 'app' && <TermsConsentDialog gate={termsGate} onSignOut={signOutAndRestart} />}
    </>
  );
}

export default function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* SafeAreaProvider は最外殻に置く。各画面は useSafeAreaInsets() で
          ノッチ／Dynamic Island／ホームインジケータの実寸を取得する。 */}
      <SafeAreaProvider>
        <LanguageProvider>
          <PlaybackProvider>
            <AppInner />
          </PlaybackProvider>
        </LanguageProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLOR_BG },
  body: { flex: 1 },
  /** ホームの透明フッター。本体の上へ重ねる（列から外す） */
  footerFloat: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  // プレイリストの背景は再生バーの裏まで届かないので、バーの周りにも同じ地色を敷く
  footerOnPlaylist: { backgroundColor: PLAYLIST_BACKGROUND },
  // 起動判定中の一瞬だけ出る空の画面。app.json の splash/backgroundColor と
  // 同じ #0E0C20 にして、ネイティブ起動画面 → この画面 → LaunchFlow の間で
  // 背景色が一瞬だけ #171430 に化けるフラッシュを防ぐ（launch_onboarding_spec 準拠）。
  launchRoot: { flex: 1, backgroundColor: '#0E0C20' },
  // タブ画面（styles.root=#171430）のフェードインの裏地。LaunchFlow と同じ
  // #0E0C20 にしておくことで、フェード中の透明な部分は直前の LaunchFlow と
  // 同じ色に見え、不透明になるにつれて #171430 へ自然に色が変わる
  // （DESIGN.md の仕様どおり、ディスカバー以降の地色は #171430 のまま変えない。
  //  ここは色を統一するのではなく、その色差をクロスフェードで自然に見せる）。
  appFadeBackdrop: { flex: 1, backgroundColor: '#0E0C20' },
});
