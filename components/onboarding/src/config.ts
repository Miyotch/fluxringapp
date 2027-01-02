// オンボーディングの数値と素材は、すべてこのファイルにあります。
// 絵・ロゴ・音・文・秒数の差し替えは、このファイルと assets/ だけで済みます。
import type { ImageSourcePropType } from 'react-native';

/** 画像と音は require() で渡します（number または、Web では URI） */
type Src = number;

// ---------------------------------------------------------------- 差し替える素材（【仮】は決まり次第、替えます）
/** 大きいアイコン（線で編んだ環）。V13big（元の色）で決定（2026-12-31） */
export const RING = {
  image: require('../assets/ring_big.png') as Src,
  /** 画像の幅 ÷ 環の外径 */
  boxRatio: 1200 / 1082,
  temporary: false,
};

/** テキストロゴ。白い字・透明地（まわりに細い余白つき）。2026-12-31 に決定 */
export const LOGO = {
  image: require('../assets/logo.png') as Src,
  /** 画像の縦 ÷ 横 */
  aspect: 0.12500,
  /** 一字ずつの左端・右端（画像の幅を 1 とした割合）。F L U X R I N G の順 */
  letters: [[0.0003, 0.0900], [0.1122, 0.2011], [0.2226, 0.3386], [0.3606, 0.4702], [0.5385, 0.6440], [0.6677, 0.7192], [0.7436, 0.8605], [0.8892, 0.9997]] as ReadonlyArray<readonly [number, number]>,
  temporary: false,
};

/** 【仮】ホワイトノイズ。継ぎ目なく繰り返す一本の音（ステレオ） */
export const NOISE = {
  file: require('../assets/noise.m4a') as Src,
  /** 音に入っている波の [長さ（秒）, 高さ 0〜1]。線と星雲の明るさを、この波に合わせます */
  waves: [[9.2, 0.5], [8.4, 0.8], [10.6, 0.95], [7.9, 0.74], [11.3, 0.9], [9.7, 0.83]] as ReadonlyArray<readonly [number, number]>,
  /** ページごとの音量（1枚目を 1 とする） */
  volume: [1, 0.42, 0.36],
  /** 入り、ページ替わり、消音、消音の解除、終わり（秒）。終わりは、画面が薄れる時間より長くならない */
  fade: { in: 3.5, page: 2.4, mute: 0.12, unmute: 1.5, leave: 1.4 },
  temporary: true,
};

// ---------------------------------------------------------------- 決まっている素材
export const SKY = {
  phone: {
    w: 402, h: 874,
    still: require('../assets/still_phone.jpg') as ImageSourcePropType,
    nebula: require('../assets/nebula_phone.png') as Src,
    starsFixed: require('../assets/stars_fixed_phone.png') as Src,
    starsDrift: require('../assets/stars_drift_phone.png') as Src,
  },
  tablet: {
    w: 1366, h: 1024,
    still: require('../assets/still_tablet.jpg') as ImageSourcePropType,
    nebula: require('../assets/nebula_tablet.png') as Src,
    starsFixed: require('../assets/stars_fixed_tablet.png') as Src,
    starsDrift: require('../assets/stars_drift_tablet.png') as Src,
  },
};

export const UI = {
  shade: require('../assets/shade.png') as ImageSourcePropType,
  soundOn: require('../assets/icon_sound_on.png') as ImageSourcePropType,
  soundOff: require('../assets/icon_sound_off.png') as ImageSourcePropType,
};

// ---------------------------------------------------------------- 文
/** フォントの名前。渡し済みの「フォント」一式（AppText.tsx の fonts）と同じです */
export const FONTS = { serif: 'NotoSerifJP-Regular', sans: 'NotoSansJP-Regular', sansMedium: 'NotoSansJP-Medium' };

export const COPY = {
  page1: '世界は少し騒がしい',
  page2: '静けさを手に入れるアプリ',
  page3: 'FLUX RING',
};

// ---------------------------------------------------------------- 時間（秒）
export const TIME = {
  /** 各ページを見せる時間 */
  dwell: [5.6, 4.4, 7.8],
  /** 次へ移る時間（1→2、2→3、3→今ある登録・ログイン画面） */
  move: [1.7, 2.3, 1.5],
  /** 指で送って離した後、収まるまで */
  settle: 0.45,
  /** 3枚目を指で送った時に、今ある画面へ薄れる時間（音も同じ長さで消える） */
  settleEnd: 0.9,
  /** 描画の準備をこの秒数まで待つ。過ぎたら、止まった夜空と、環とロゴの絵で進める */
  prepare: 5,
  /** 端末の「視差効果を減らす」設定の時に、見せる時間へ足す秒 */
  reducedExtra: 1.5,
  /** 1枚目：文が灯る [始まり, 終わり]、線が現れる [始まり, 終わり] */
  text1: [0.6, 2.0],
  line1: [0.9, 3.1],
  /** 3枚目：光が輪を一周する [始まり, 長さ] */
  orbit: [0.15, 1.9],
  /** 3枚目：ロゴ。最初の字の始まり、一字が灯る長さ、最後の字までのずれ */
  logo: { from: 0.55, each: 1.2, spread: 0.95 },
  /** 3枚目：回転の始まり、長さ、回る回数（時計回り）。入れ替わりは回転の 9〜27% の間 */
  spin: { at: 2.75, length: 3.7, turns: 4, swap: [0.09, 0.27] },
} as const;

// ---------------------------------------------------------------- 大きさ（pt）
export type Layout = ReturnType<typeof layout>;
export function layout(W: number, H: number, top: number, bottom: number) {
  const tablet = Math.min(W, H) >= 600;
  const low = H < 740; // iPhone SE など
  /** 文・輪・ロゴの中心。画面の高さの 46%（目で見た中央） */
  const cy = H * 0.46;
  /** 環の外径の半分 */
  const Ro = tablet ? Math.min(W, H) * 0.3 : Math.min(W * 0.448, H * 0.235);
  /** 線の輪の半径 */
  const R = Ro * 0.79;
  const f = tablet
    ? { h1: 46, h2: 44 }
    : low
      ? { h1: 26, h2: 23 }
      : { h1: 28, h2: Math.min(26, W / 15.5) };
  return {
    W, H, tablet, low, cy, Ro, R, ...f,
    logoWidth: Ro * 0.577 * 1.6,
    /** 1・2枚目の波の線の高さ＝輪のいちばん下 */
    lineY: cy + R,
    waveHeight: tablet ? 62 : H * 0.046,
    twist: tablet ? 34 : 24,
    dotsY: H - bottom - (low ? 20 : 26),
    muteTop: top + (tablet ? 8 : low ? -6 : -4),
  };
}
