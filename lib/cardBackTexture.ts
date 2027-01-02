/**
 * cardBackTexture.ts — 3Dカード裏面テクスチャの生成（Skia オフスクリーン）
 * ------------------------------------------------------------------
 * カード裏面のデザイン
 *   ・横帯グラデーション（磨きアルミの映り込み）
 *   ・縦ヘアライン（決定論ハッシュ）
 *   ・斜めの光沢一筋＋上端ハイライト/下端シェード
 *   ・刻印文字（No. / TAP / タイトル / Story / 原材料 / 周波数 / 作家名）
 * を CPU の Skia サーフェスに描き、RGBA ピクセル列で返す。
 * 呼び出し側（CardGL）が three.js の DataTexture に変換して裏面に貼る。
 */

import { Platform } from 'react-native';
import { cardFont, type CardFont } from './skiaFonts';
import {
  Skia,
  matchFont,
  TileMode,
  PaintStyle,
  BlendMode,
  BlurStyle,
  AlphaType,
  ColorType,
  SkFont,
  SkCanvas,
  SkImage,
} from '@shopify/react-native-skia';
/**
 * 裏面に刻む内容。以前は RN 版の裏面コンポーネント components/CardBack.tsx が
 * 持っていたが、裏面は GL のテクスチャ描画へ一本化され、そちらは使われなく
 * なったので、実際にこの型でテクスチャを焼くこのモジュールへ移した。
 */
export type CardBackData = {
  serial?: string;         // 'No. 001'
  title: string;
  story?: string;
  materials?: string[];    // 原材料（例: ['朝の空気', '低い持続音']）
  tuning?: string;         // 調律名（例: '純正律'）
  frequencies?: string[];  // 周波数のみ（例: ['432 Hz', '7.83 Hz']）
  artistLink?: boolean;
  artist?: string;         // 作家名（artists.name）
  /** 用途タグ（例: ['睡眠', '勉強', '集中力']）。Story の真下に「ー case ー」の
   *  見出しとともに並べる。Firestore tracks/{id}.useCases から。 */
  useCases?: string[];
  /** 所属シリーズ名。あるときだけ作家名の上に「ー series ー」＋シリーズ名を刻む */
  series?: string;
};

// 磨きアルミの帯色
const BAND_COLORS = [
  '#AEB4BD', '#E6E9EE', '#9CA2AB', '#D9DDE3',
  '#B6BBC4', '#EDEFF3', '#A4AAB3', '#CDD1D8',
];
const BAND_POS = [0, 0.16, 0.33, 0.48, 0.62, 0.78, 0.9, 1];

function hash(x: number): number {
  const s = Math.sin(x * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

// 文字の送り幅（次の文字を置く位置の基準）。
// font.measureText() は「インクの外接矩形幅」を返す（SkFont.d.ts の戻り値型が
// SkRect であることからも分かる）ため、送り幅としては使えない。全角括弧
// （）のようにインク（見える曲線）が送り幅よりかなり細い・片側に寄った字形だと、
// これを送り幅として使うと次の文字が重なって描かれ、括弧が隠れてしまう
// （漢字はインク幅≒送り幅なのでこれまで問題が表面化していなかった）。
// 正しい送り幅は getGlyphIDs()+getGlyphWidths()（advanceX）で取る。
function estWidth(text: string, fs: number, font: SkFont | null): number {
  if (font) {
    try {
      const glyphs = font.getGlyphIDs(text);
      const w = font.getGlyphWidths(glyphs).reduce((a, b) => a + b, 0);
      if (w > 0) return w;
    } catch {}
  }
  let w = 0;
  for (const ch of text) w += ch.charCodeAt(0) < 256 ? fs * 0.52 : fs;
  return w;
}

// 文字数固定の折り返し（幅ではなく「1行20文字・最大4行=80文字」で機械的に区切る）。
// 改行は考慮せず、文字数だけで maxLines 行に分割し、超過分は切り捨てる。
// 行頭禁則: 次の行が句読点・閉じ括弧で始まるときは、その文字を前の行に
// ぶら下げる（1行は最大 charsPerLine+1 文字。「空気／。」のように句点だけが
// 次の行の頭に落ちるのを防ぐ）。
const NO_LINE_START = new Set([...'、。，．,.）)」』】〕〉》！？!?ー…・：；']);
function wrapFixedChars(text: string, charsPerLine: number, maxLines: number): string[] {
  const chars = [...text.replace(/\s*\n\s*/g, '')];
  const lines: string[] = [];
  let i = 0;
  while (i < chars.length && lines.length < maxLines) {
    let end = Math.min(chars.length, i + charsPerLine);
    if (end < chars.length && NO_LINE_START.has(chars[end])) end += 1;
    lines.push(chars.slice(i, end).join(''));
    i = end;
  }
  return lines;
}

/** Story is limited to 20 characters × 4 lines. */
export const STORY_MAX_CHARS = 80;
export function clampStory(text: string): string {
  const chars = [...text.replace(/\s*\n\s*/g, '')];
  if (chars.length <= STORY_MAX_CHARS) return chars.join('');
  return chars.slice(0, STORY_MAX_CHARS - 1).join('') + '…';
}

// 全角/半角の概算幅で折り返し（日本語は文字単位で折る）
function wrap(text: string, fs: number, maxW: number, font: SkFont | null, maxLines: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const ch of text) {
    if (ch === '\n') { lines.push(cur); cur = ''; continue; }
    if (estWidth(cur + ch, fs, font) > maxW && cur.length > 0) {
      lines.push(cur);
      cur = ch;
      if (lines.length >= maxLines) return lines;
    } else {
      cur += ch;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, maxLines);
}

const JP_FONT = Platform.select({ ios: 'Hiragino Mincho ProN', default: 'serif' });

function makeFont(size: number, weight: string = '400', family: string = JP_FONT ?? 'serif', kind: CardFont = 'sans'): SkFont | null {
  const bundled = cardFont(size, kind);
  if (bundled) return bundled;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return matchFont({ fontFamily: family, fontSize: size, fontStyle: 'normal', fontWeight: weight as any });
  } catch {
    return null;
  }
}

export type BackPixels = { pixels: Uint8Array; width: number; height: number };

/**
 * 裏面デザインを描画して RGBA ピクセルを返す（失敗時 null）。
 * W:H は 2:3（カードと同比率）を渡すこと。
 */
export function renderCardBackPixels(data: CardBackData, W = 512, H = 768): BackPixels | null {
  const surface = Skia.Surface.Make(W, H);
  if (!surface) return null;
  let snapshot: SkImage | null = null;
  try {
    const c = surface.getCanvas();

    // 設計座標: CardBack は幅~250dp想定 → テクスチャ幅512 に等倍換算
    const f = W / 250;
    const pad = 16 * f;

    // ── アルミ下地 ──
    const bg = Skia.Paint();
    bg.setShader(
      Skia.Shader.MakeLinearGradient(
        { x: 0, y: 0 }, { x: W, y: 0 },
        BAND_COLORS.map((cc) => Skia.Color(cc)), BAND_POS, TileMode.Clamp,
      ),
    );
    c.drawRect(Skia.XYWHRect(0, 0, W, H), bg);

    // 縦ヘアライン
    const lp = Skia.Paint();
    lp.setStyle(PaintStyle.Stroke);
    const nLines = Math.round(W * 0.55);
    for (let i = 0; i < nLines; i++) {
      const x = hash(i * 3.1) * W;
      const w = (0.5 + hash(i * 7.7) * 0.9) * f;
      const a = 0.02 + hash(i * 5.3) * 0.09;
      const light = hash(i * 9.7) < 0.5;
      lp.setStrokeWidth(w);
      lp.setColor(Skia.Color(light ? `rgba(255,255,255,${a.toFixed(3)})` : `rgba(30,34,40,${a.toFixed(3)})`));
      c.drawLine(x, 0, x, H, lp);
    }

    // 斜めの光沢一筋
    const sheen = Skia.Paint();
    sheen.setShader(
      Skia.Shader.MakeLinearGradient(
        { x: W * 0.1, y: 0 }, { x: W * 0.9, y: H },
        [Skia.Color('rgba(255,255,255,0)'), Skia.Color('rgba(255,255,255,0.10)'), Skia.Color('rgba(255,255,255,0)')],
        [0.35, 0.5, 0.65], TileMode.Clamp,
      ),
    );
    c.drawRect(Skia.XYWHRect(0, 0, W, H), sheen);

    // 面取り: 上端ハイライト／下端シェード
    const hl = Skia.Paint();
    hl.setColor(Skia.Color('rgba(255,255,255,0.5)'));
    c.drawRect(Skia.XYWHRect(0, 0, W, 2 * f), hl);
    const sh = Skia.Paint();
    sh.setColor(Skia.Color('rgba(20,24,30,0.35)'));
    c.drawRect(Skia.XYWHRect(0, H - 2 * f, W, 2 * f), sh);

    // ── 刻印（テキスト） ──
    const tp = Skia.Paint();
    const draw = (text: string, x: number, y: number, fs: number, color: string, align: 'l' | 'c' | 'r' = 'l') => {
      const font = makeFont(fs);
      if (!font) return;
      tp.setColor(Skia.Color(color));
      const w = estWidth(text, fs, font);
      const dx = align === 'c' ? -w / 2 : align === 'r' ? -w : 0;
      c.drawText(text, x + dx, y, tp, font);
    };

    // 上端: No. / TAP（CardBack と同配置）
    draw(data.serial ?? 'No. 001', pad, pad + 9 * f, 9 * f, 'rgba(40,46,54,0.75)');
    draw('TAP', W - pad, pad + 9 * f, 9 * f, 'rgba(40,46,54,0.9)', 'r');

    // 中央スタック（CardBack の body 構成: タイトル→Story→罫→原材料→周波数→作家名）
    let y = H * 0.26;
    const cxx = W / 2;
    const gap = 12 * f;

    draw(data.title, cxx, y, 22 * f, '#22262C', 'c');
    y += 14 * f + gap;

    if (data.story) {
      const fs = 12.5 * f;
      const lh = 21 * f;
      const lines = wrap(data.story, fs, W - pad * 2 - 8 * f, makeFont(fs), 6);
      for (const ln of lines) {
        draw(ln, pad + 4 * f, y, fs, '#33383F');
        y += lh;
      }
      y += gap * 0.5;
    }

    // 罫線（幅24dp相当・中央）
    const rulePaint = Skia.Paint();
    rulePaint.setColor(Skia.Color('rgba(40,46,54,0.45)'));
    c.drawRect(Skia.XYWHRect(cxx - 12 * f, y, 24 * f, 1 * f), rulePaint);
    y += gap * 1.4;

    if (data.materials && data.materials.length > 0) {
      draw('原 材 料', cxx, y, 10 * f, '#565C64', 'c');
      y += 10 * f * 0.5 + gap;
      draw(data.materials.join('・'), cxx, y, 15 * f, '#22262C', 'c');
      y += 15 * f * 0.5 + gap;
    }

    if (data.frequencies && data.frequencies.length > 0) {
      draw(data.frequencies.join('　'), cxx, y, 12 * f, '#3A5560', 'c');
      y += 12 * f * 0.5 + gap;
    }

    if (data.artist) {
      draw(data.artist.split('').join(' '), cxx, y, 11 * f, '#575E67', 'c');
    }

    snapshot = surface.makeImageSnapshot();
    const img = snapshot;
    const px = img.readPixels(0, 0);
    if (!px) return null;
    return { pixels: px instanceof Uint8Array ? px : new Uint8Array(px as ArrayLike<number>), width: W, height: H };
  } finally {
    snapshot?.dispose();
    surface.dispose();
  }
}

/* ════════════════════════════════════════════════════════════════
   アルミ削り出し面の刻印テクスチャ（Web版リファレンス __dvMakeInk 移植）
   ------------------------------------------------------------------
   金属地の質感（ヘアライン・スカイ反射・スペキュラ）は GLSL 側
   （lib/cardShaders.ts の ALUMINUM_FRAGMENT_SHADER）で procedural に
   描くため、ここでは「文字の刻印」だけを透明背景に描画し、シェーダー側で
   アルファ合成する。
   論理座標系はリファレンスの 1024×1536 をそのままテクスチャ解像度として
   使う（f=1・座標変換不要）。リファレンスは 2048×4096（2倍）だが、
   モバイル端末のメモリ・生成コストを優先し 1x で採用（数値レベルで
   一致させるべき優先項目は「彫り込みの3層アルゴリズム」であって
   解像度そのものではないため）。
   ════════════════════════════════════════════════════════════════ */

// 参照CSSのカード幅（authored 基準）。刻印テクスチャ・ストーリー面の両方が
// この幅を基準に px を写すため、両者より前で1度だけ宣言する。
const REF_W = 188.6;
const INK_LW = 1024;
const INK_LH = 1536;
// 作家名（＋"›"）の描画Yオフセット（下端から）。タップ判定（ARTIST_HIT_ZONE）
// にも同じ値を使い、描画位置とヒットテストがずれないようにする。
const ARTIST_NAME_Y_OFFSET = 190;
// アルミ刻印面は参照実装 window.__dvMakeInk（fr_v98_FIX.html）の値に厳密に従う。
// tonmana_usage_map.md §2「カード裏（ストーリー面）」は別デザイン（renderStoryBackPixels
// が対応）の規定であり、アルミ面には適用しない。__dvMakeInk はゴシック
// （Hiragino Sans）を使う。
const INK_FONT = Platform.select({
  ios: 'Hiragino Sans',
  android: 'sans-serif',
  default: 'sans-serif',
});

// __dvMakeInk はテクスチャ座標系（1024×1536）に直接 px で記述されており、
// CSS px → テクスチャ px の換算（ipx）は不要（参照が既に 1x で書かれているため）。
// 「もう少し濃く」の指摘に合わせて、地の色自体を暗く（rgb(56,61,72) → rgb(28,30,38)）。
// タイトル等は既に alpha=1（最大）のため、これ以上濃くするには地の色を暗くするしかない。
const alum = (a: number) => `rgba(28,30,38,${a})`;

export type AluminumInkData = CardBackData & {
  /** 通し番号のみ（'No. ' 込みで CardBackData.serial を渡してもよい） */
  no?: string;
  /** 周波数配列。未指定なら frequencies を使う */
  freqs?: string[];
};

/**
 * 彫り込み文字（carve）: 同じ文字を3回重ね描きして V字に削った陰影を作る。
 *   1) 暗い影（上2pxオフセット・彫りの上エッジの陰）
 *   2) 明るいハイライト（下2pxオフセット・彫りの下エッジの照り返し）
 *   3) 彫りの底（オフセットなし）
 * 3層構造・オフセット量・色は __dvMakeInk の carve() 準拠。
 */
function carve(
  c: SkCanvas,
  text: string,
  x: number,
  y: number,
  fs: number,
  weight: string,
  letterSpacingPx: number,
  align: 'l' | 'c' | 'r' = 'c',
) {
  const font = makeFont(fs, weight, INK_FONT);
  if (!font) return;
  const drawLayer = (dy: number, color: string) => {
    const paint = Skia.Paint();
    paint.setColor(Skia.Color(color));
    const chars = [...text];
    const widths = chars.map((ch) => estWidth(ch, fs, font));
    const total = widths.reduce((a, b) => a + b, 0) + letterSpacingPx * Math.max(0, chars.length - 1);
    let cx = align === 'c' ? x - total / 2 : align === 'r' ? x - total : x;
    chars.forEach((ch, i) => {
      c.drawText(ch, cx, y + dy, paint, font);
      cx += widths[i] + letterSpacingPx;
    });
  };
  drawLayer(-2, 'rgba(22,24,32,0.85)');   // 1) 上2px: 暗い影
  drawLayer(2, 'rgba(255,255,255,0.55)'); // 2) 下2px: 明るいハイライト
  drawLayer(0, 'rgba(96,102,114,0.95)');  // 3) 中央: 彫りの底
}

/**
 * 単色・字間px指定の1行描画（__dvMakeInk の print() 相当）。
 * 戻り値は文字送り込みの合計幅（字間込み）。NAOKI OKA の直後に '›' を
 * 置く位置計算に使う。
 */
function printAlum(
  c: SkCanvas,
  text: string,
  x: number,
  y: number,
  fs: number,
  weight: string,
  color: string,
  letterSpacingPx: number,
  align: 'l' | 'c' | 'r' = 'c',
  kind: CardFont = 'sans',
): number {
  const font = makeFont(fs, weight, INK_FONT, kind);
  if (!font) return 0;
  const paint = Skia.Paint();
  paint.setColor(Skia.Color(color));
  const chars = [...text];
  const widths = chars.map((ch) => estWidth(ch, fs, font));
  const total = widths.reduce((a, b) => a + b, 0) + letterSpacingPx * Math.max(0, chars.length - 1);
  let cx = align === 'c' ? x - total / 2 : align === 'r' ? x - total : x;
  chars.forEach((ch, i) => {
    c.drawText(ch, cx, y, paint, font);
    cx += widths[i] + letterSpacingPx;
  });
  return total;
}

// printAlum と同じ計算で、描画せずに幅だけを測る（ブロック全体を実測幅で
// 中央に配置するために使う。固定の目安幅だと実際のフォント計量とズレて
// 左右の余白が揃わないことがあるため）。
function measureAlumWidth(
  text: string,
  fs: number,
  font: SkFont | null,
  letterSpacingPx: number,
): number {
  const chars = [...text];
  const widths = chars.map((ch) => estWidth(ch, fs, font));
  return widths.reduce((a, b) => a + b, 0) + letterSpacingPx * Math.max(0, chars.length - 1);
}

/**
 * アルミ裏面の刻印のみを透明背景に描画して RGBA ピクセルを返す（失敗時 null）。
 * 金属地・ヘアライン・反射は GLSL シェーダー側が担当する。
 * 数値は __dvMakeInk（fr_v98_FIX.html:1908-1961）の 1x（window.__dvFontScale=1.0）を
 * そのままテクスチャ px として採用（座標系が既に一致しているため換算なし）。
 */
export function renderAluminumInkPixels(
  data: AluminumInkData,
  W = INK_LW,
  H = INK_LH,
): BackPixels | null {
  const surface = Skia.Surface.Make(W, H);
  if (!surface) return null;
  let snapshot: SkImage | null = null;
  try {
    const c = surface.getCanvas();
    c.clear(Skia.Color('rgba(0,0,0,0)')); // 透明背景（金属地はシェーダー側）

    const cx = W / 2;

    // 上端は タイトル → No. の 2 行だけ（2026-11-30 代表指示）。以前は先頭に
    // 見出しの「FluxRing」（y=180・62px の彫り込み）があり、No. が曲名より上だった。
    // FluxRing を外したぶん、2 行と中段の開始位置（STACK_TOP）を同じだけ上げる。
    // タイトル 52px / weight600 / 字間6px（文字が詰まって見えるとの指摘のため
    // 2px→6pxへ拡大）
    printAlum(c, data.title, cx, 196, 52, '600', alum(1), 6, 'c', 'serif'); // 曲名は Noto Serif JP
    // No.（彫り込み・字間6px）※通し番号
    carve(c, data.no ?? data.serial ?? 'No. 001', cx, 284, 38, '500', 6, 'c');

    // ── 中段（Story → case → 調律 → series）は1本の段組みとして組む ──
    // 以前は Story〜調律を上から積み、series と作家名を下端からの固定座標で
    // 置いていたため、両者の間に衝突の確認がなく、Story が3〜4行のカードや
    // case の無いシリーズ曲で「調律」と「series」の行が重なっていた。
    // いまは全体の高さを先に測り、[STACK_TOP, STACK_BOTTOM] に収まるよう
    //   1) 段の間隔を MIN まで詰める → 2) それでも溢れたら Story の行を減らす
    // の順で調整してから、ブロック全体を縦中央に置く。作家名は従来どおり固定。
    const nameY = H - ARTIST_NAME_Y_OFFSET;
    const STACK_TOP = 388;                // Story 1行目のベースラインの上限（No. の 104px 下）
    const STACK_BOTTOM = nameY - 110;     // 最後の行のベースラインの下限（作家名との余白）
    const SECTION_GAP = 128;              // 前の段の最終行 → 次の見出し
    const SECTION_GAP_MIN = 84;

    const STORY_FS = 42;
    const STORY_LH = 72;
    const STORY_LS = 2;
    const CHARS_PER_LINE = 20;
    const storyFont = makeFont(STORY_FS, '300', INK_FONT);
    let storyLines = data.story ? wrapFixedChars(clampStory(data.story), CHARS_PER_LINE, 4) : [];

    // case: 全角スペース区切りで詰め、はみ出す手前で折り返す（最大2行）
    const CASE_FS = 40;
    const CASE_LS = 6;
    const CASE_LH = 58;
    const useCases = (data.useCases ?? []).map((s) => s.trim()).filter(Boolean);
    const caseLines: string[] = [];
    if (useCases.length > 0) {
      const caseFont = makeFont(CASE_FS, '300', INK_FONT);
      const maxW = W - 224; // Story ブロックと同程度の左右マージン
      let cur = '';
      for (const tag of useCases) {
        const next = cur ? cur + '　' + tag : tag;
        if (cur && measureAlumWidth(next, CASE_FS, caseFont, CASE_LS) > maxW) {
          caseLines.push(cur);
          if (caseLines.length >= 2) { cur = ''; break; }
          cur = tag;
        } else {
          cur = next;
        }
      }
      if (cur && caseLines.length < 2) caseLines.push(cur);
    }

    // 調律名＋全角スペース＋周波数群（周波数は data.freqs、無ければ frequencies）。
    // 原材料(materials)はこのアルミ面には出さない。
    const tuning = data.tuning ?? '';
    const freqs = (data.freqs ?? data.frequencies ?? []).filter(Boolean);
    const tuneText = tuning || freqs.length > 0 ? [tuning, ...freqs].filter(Boolean).join('　') : '';
    const seriesName = data.series?.trim() ?? '';

    // 段の定義。lead は「見出し → 1行目」、lh は2行目以降の行送り。
    type Section = { heading: string; lines: string[]; lead: number; lh: number };
    const sections: Section[] = [];
    if (caseLines.length > 0) sections.push({ heading: 'ー case ー', lines: caseLines, lead: CASE_LH, lh: CASE_LH });
    // 調律の見出しは内容が空でも従来どおり出す（全カード共通の見出し）
    sections.push({ heading: 'ー 調律 ー', lines: tuneText ? [tuneText] : [], lead: 70, lh: 70 });
    if (seriesName) sections.push({ heading: 'ー series ー', lines: [seriesName], lead: 58, lh: 58 });

    const sectionSpan = (s: Section) => (s.lines.length > 0 ? s.lead + (s.lines.length - 1) * s.lh : 0);
    const storySpan = () => Math.max(0, storyLines.length - 1) * STORY_LH;
    const totalSpan = (gap: number) =>
      storySpan() +
      sections.reduce((sum, s, i) => sum + (i === 0 && storyLines.length === 0 ? 0 : gap) + sectionSpan(s), 0);

    const room = STACK_BOTTOM - STACK_TOP;
    let gap = SECTION_GAP;
    if (totalSpan(gap) > room) {
      const gapsCount = storyLines.length > 0 ? sections.length : sections.length - 1;
      const over = totalSpan(gap) - room;
      gap = Math.max(SECTION_GAP_MIN, gap - Math.ceil(over / Math.max(1, gapsCount)));
    }
    // それでも溢れたら Story を1行ずつ減らす（最終行の末尾を「…」にする）
    let storyTruncated = false;
    while (storyLines.length > 1 && totalSpan(gap) > room) {
      storyLines = storyLines.slice(0, -1);
      storyTruncated = true;
    }
    if (storyTruncated && storyLines.length > 0) {
      const last = [...storyLines[storyLines.length - 1]];
      storyLines[storyLines.length - 1] = last.slice(0, Math.max(0, last.length - 1)).join('') + '…';
    }

    let y = Math.max(STACK_TOP, STACK_TOP + (room - totalSpan(gap)) / 2);

    // Story 42px / weight300 / lh72。左右の余白を揃えるため、実測でもっとも幅の
    // 広い行を基準にブロックをカード中央へ置き、左揃えで描く。
    if (storyLines.length > 0) {
      const blockWidth = Math.max(
        ...storyLines.map((ln) => measureAlumWidth(ln, STORY_FS, storyFont, STORY_LS)),
      );
      const blockX = (W - blockWidth) / 2;
      storyLines.forEach((ln, i) => {
        if (i > 0) y += STORY_LH;
        printAlum(c, ln, blockX, y, STORY_FS, '300', alum(1), STORY_LS, 'l');
      });
    }

    // 見出し 32px / weight300 / 字間8px / alpha.75、内容 40px / weight300 / 字間6px
    sections.forEach((s, i) => {
      if (i > 0 || storyLines.length > 0) y += gap;
      printAlum(c, s.heading, cx, y, 32, '300', alum(0.75), 8, 'c');
      s.lines.forEach((ln, j) => {
        y += j === 0 ? s.lead : s.lh;
        printAlum(c, ln, cx, y, 40, '300', alum(1), 6, 'c');
      });
    });

    // Artist名 40px / weight400 / 字間10px / 大文字。直後に '›' を添える。
    // 名前＋間隔＋シェブロンの合計幅を先に測ってから cx を中心に配置することで、
    // 名前だけを中心に置いてシェブロン分だけ右へ余分に伸びる非対称を避ける。
    const signature = (data.artist ?? '').toUpperCase();
    const nameFont = makeFont(40, '400', INK_FONT);
    const nameLetterSpacing = 10;
    const nameChars = [...signature];
    const nameWidths = nameChars.map((ch) => estWidth(ch, 40, nameFont));
    const nw =
      nameWidths.reduce((a, b) => a + b, 0) + nameLetterSpacing * Math.max(0, nameChars.length - 1);
    const chevronGap = 26;
    const chevronW = estWidth('›', 42, makeFont(42, '400', INK_FONT));
    const groupW = nw + (data.artistLink === false ? 0 : chevronGap + chevronW);
    const nameX = cx - groupW / 2 + nw / 2;
    if (signature) {
      printAlum(c, signature, nameX, nameY, 40, '400', alum(1), nameLetterSpacing, 'c');
      if (data.artistLink !== false) printAlum(c, '›', nameX + nw / 2 + chevronGap, H - 192, 42, '400', alum(0.75), 0, 'l');
    }

    snapshot = surface.makeImageSnapshot();
    const img = snapshot;
    // GLSL 側で `mix(metalColor, ink.rgb, ink.a)` とストレートアルファ合成する
    // ため、Unpremul（非乗算アルファ）で明示的に読み出す（既定値に依存しない）。
    const px = img.readPixels(0, 0, {
      width: W,
      height: H,
      colorType: ColorType.RGBA_8888,
      alphaType: AlphaType.Unpremul,
    });
    if (!px) return null;
    return { pixels: px instanceof Uint8Array ? px : new Uint8Array(px as ArrayLike<number>), width: W, height: H };
  } finally {
    snapshot?.dispose();
    surface.dispose();
  }
}

/**
 * 作家名（＋"›" シェブロン）のタップ領域。UV座標（0..1、テクスチャ幅/高さに
 * 対する比率）。呼び出し側（CardGL）は、裏面がほぼ定位置（Q_BACK）付近で
 * 静止しているときだけ、この矩形をカードの実寸（backScale・持ち上げ込み）へ
 * スケールしてヒットテストする。
 *
 * 横幅は実際の作家名の文字数で伸び縮みする（printAlum は cx を中心に左右
 * 対称に組む＝ nameX±groupW/2）が、ここでは「たいていの名前をカバーする
 * 固定の半幅」にしている（実機調整ポイント: 長い作家名で端が当たり判定から
 * 外れる場合はここを広げる）。
 */
export const ARTIST_HIT_ZONE = {
  yTop: (INK_LH - ARTIST_NAME_Y_OFFSET - 70) / INK_LH,
  yBottom: (INK_LH - ARTIST_NAME_Y_OFFSET + 40) / INK_LH,
  xHalfWidth: 0.34,
} as const;

/**
 * 作家名の直後の "›" だけのタップ領域（横方向）。UV座標。
 * 作家名の幅は名前の長さで変わるので、描画（renderAluminumInkPixels）と同じ式で
 * "›" の中心を出す。指で押せるよう、見た目より広い半幅（CHEVRON_HIT_HALF_PX）を取る。
 * 縦は ARTIST_HIT_ZONE（yTop / yBottom）をそのまま使う。
 */
const CHEVRON_HIT_HALF_PX = 90;
export function artistChevronHitX(artist?: string): { xCenter: number; halfWidth: number } {
  const signature = (artist ?? '').toUpperCase();
  const nameFont = makeFont(40, '400', INK_FONT);
  const chars = [...signature];
  const nw =
    chars.map((ch) => estWidth(ch, 40, nameFont)).reduce((a, b) => a + b, 0) +
    10 * Math.max(0, chars.length - 1);
  const chevronGap = 26;
  const chevronW = estWidth('›', 42, makeFont(42, '400', INK_FONT));
  const groupW = nw + chevronGap + chevronW;
  const nameX = INK_LW / 2 - groupW / 2 + nw / 2;
  const chevronCenter = nameX + nw / 2 + chevronGap + chevronW / 2;
  return { xCenter: chevronCenter / INK_LW, halfWidth: CHEVRON_HIT_HALF_PX / INK_LW };
}

/* ════════════════════════════════════════════════════════════════
   ストーリー面（card_parts_standalone2 v98 準拠・ホーム用）
   ・下地 #0d1330 → 作品画像を左右反転＋blur(15px)で敷く（bk-gem）
   ・白青の縦ティント（bk-gemtint 214,228,247/.60 → 241,247,255/.72）
   ・紺の刻印: No.(左上)/TAP(右上)/タイトル/Story(最大5行)/罫線/
     原材料/周波数/作家名（各 fs・字間・色は参照CSSの値）
   ・金属フレーム: 太さ0.025w・縦5段グラデ #E6F2FF→#9FB2C8→#57697F→
     #4FB5C9→#6FCFE0（bk-frame）
   ・斜め147°の反射帯（bk-refl pos.7 w.16 i.3・screen合成）＋
     シアンの内側フレネル光（117,201,230/.28）
   参照カード幅 188.6 を基準にテクスチャへ等倍スケール。
   ════════════════════════════════════════════════════════════════ */


// 字間つき描画（CSS letter-spacing 相当）
function drawSpaced(
  c: SkCanvas,
  text: string,
  x: number,
  y: number,
  fs: number,
  color: string,
  lsEm: number,
  align: 'l' | 'c' | 'r' = 'l',
  kind: CardFont = 'sans',
) {
  const font = makeFont(fs, '400', undefined, kind);
  if (!font) return;
  const paint = Skia.Paint();
  paint.setColor(Skia.Color(color));
  const chars = [...text];
  const ls = lsEm * fs;
  const widths = chars.map((ch) => estWidth(ch, fs, font));
  const total = widths.reduce((a, b) => a + b, 0) + ls * Math.max(0, chars.length - 1);
  let cx = align === 'c' ? x - total / 2 : align === 'r' ? x - total : x;
  chars.forEach((ch, i) => {
    c.drawText(ch, cx, y, paint, font);
    cx += widths[i] + ls;
  });
}

// 左右反転＋cover でイメージを敷く（bk-gem の scaleX(-1)＋object-fit:cover）
function drawMirroredCover(c: SkCanvas, img: SkImage, W: number, H: number, blurSigma: number) {
  const iw = img.width();
  const ih = img.height();
  const sc = Math.max(W / iw, H / ih);
  const dw = iw * sc;
  const dh = ih * sc;
  const p = Skia.Paint();
  if (blurSigma > 0) {
    p.setImageFilter(Skia.ImageFilter.MakeBlur(blurSigma, blurSigma, TileMode.Clamp, null));
  }
  c.save();
  c.translate(W, 0);
  c.scale(-1, 1);
  c.drawImageRect(
    img,
    Skia.XYWHRect(0, 0, iw, ih),
    Skia.XYWHRect((W - dw) / 2, (H - dh) / 2, dw, dh),
    p,
  );
  c.restore();
}

export async function renderStoryBackPixels(
  data: CardBackData,
  artworkUrl: string | undefined,
  W = 512,
  H = 768,
): Promise<BackPixels | null> {
  const surface = Skia.Surface.Make(W, H);
  if (!surface) return null;
  let snapshot: SkImage | null = null;
  try {
    const c = surface.getCanvas();
    const f = W / REF_W; // 参照単位 → テクスチャpx

    // ── 下地 ──
    const base = Skia.Paint();
    base.setColor(Skia.Color('#0d1330'));
    c.drawRect(Skia.XYWHRect(0, 0, W, H), base);

    // ── bk-gem: 作品画像（左右反転・blur15・cover） ──
    if (artworkUrl) {
      try {
        const d = await Skia.Data.fromURI(artworkUrl);
        const img = d ? Skia.Image.MakeImageFromEncoded(d) : null;
        if (img) drawMirroredCover(c, img, W, H, 15 * f);
      } catch {}
    }

    // ── bk-gemtint: フロストの縦ティント ──
    const tint = Skia.Paint();
    tint.setShader(
      Skia.Shader.MakeLinearGradient(
        { x: 0, y: 0 },
        { x: 0, y: H },
        [
          Skia.Color('rgba(214,228,247,0.60)'),
          Skia.Color('rgba(230,241,253,0.66)'),
          Skia.Color('rgba(241,247,255,0.72)'),
        ],
        [0, 0.52, 1],
        TileMode.Clamp,
      ),
    );
    c.drawRect(Skia.XYWHRect(0, 0, W, H), tint);

    // ── 刻印テキスト（座標は参照CSSのpx値 × f） ──
    drawSpaced(c, data.serial ?? 'No. 001', 26 * f, 29.2 * f, 9 * f, 'rgba(66,80,112,0.62)', 0.24, 'l');
    drawSpaced(c, 'TAP', (REF_W - 16) * f, 22.2 * f, 9 * f, 'rgba(66,80,112,0.92)', 0.16, 'r');

    // タイトル（fs23 中央 #46527A）
    drawSpaced(c, data.title, W / 2, 66 * f, 23 * f, '#46527A', 0.08, 'c', 'serif');

    // Story（fs12.5 lh1.7 字間.03em 最大5行 #3B4A72・左寄せ）
    if (data.story) {
      const fs = 12.5 * f;
      const lh = 21.25 * f;
      // 字間ぶん（約3%）を差し引いた幅で折り返す
      const lines = wrap(data.story, fs, (W - 32 * f) * 0.97, makeFont(fs), 5);
      let y = 103 * f;
      for (const ln of lines) {
        drawSpaced(c, ln, 16 * f, y, fs, '#3B4A72', 0.03, 'l');
        y += lh;
      }
    }

    // 罫線（幅64%・シアングラデ）
    {
      const lw = W * 0.64;
      const lp = Skia.Paint();
      lp.setShader(
        Skia.Shader.MakeLinearGradient(
          { x: (W - lw) / 2, y: 0 },
          { x: (W + lw) / 2, y: 0 },
          [
            Skia.Color('rgba(96,206,224,0)'),
            Skia.Color('rgba(96,206,224,0.55)'),
            Skia.Color('rgba(96,206,224,0)'),
          ],
          [0, 0.5, 1],
          TileMode.Clamp,
        ),
      );
      c.drawRect(Skia.XYWHRect((W - lw) / 2, 165.5 * f, lw, 1 * f), lp);
    }

    // 原材料 / 周波数 / 作家名（中央揃え・参照の fs/字間/色）
    if (data.materials && data.materials.length > 0) {
      drawSpaced(c, '原材料', W / 2, 182.5 * f, 11 * f, '#7C87A4', 0.36, 'c');
      drawSpaced(c, data.materials.join('・'), W / 2, 201.5 * f, 15 * f, '#2C3856', 0.2, 'c');
    }
    if (data.frequencies && data.frequencies.length > 0) {
      drawSpaced(c, data.frequencies.join(' ・ '), W / 2, 217.5 * f, 12.5 * f, '#3B7C97', 0.12, 'c');
    }
    if (data.artist) {
      drawSpaced(c, data.artist.toUpperCase(), W / 2, 238.9 * f, 12 * f, '#8890A6', 0.3, 'c');
    }

    // ── bk-frame: 金属フレーム（太さ0.025w・縦5段グラデ） ──
    {
      const fr = 0.025 * W;
      const cr = 0.085 * W;
      const fp = Skia.Paint();
      fp.setStyle(PaintStyle.Stroke);
      fp.setStrokeWidth(fr);
      fp.setShader(
        Skia.Shader.MakeLinearGradient(
          { x: 0, y: 0 },
          { x: 0, y: H },
          [
            Skia.Color('#E6F2FF'),
            Skia.Color('#9FB2C8'),
            Skia.Color('#57697F'),
            Skia.Color('#4FB5C9'),
            Skia.Color('#6FCFE0'),
          ],
          [0, 0.26, 0.52, 0.82, 1],
          TileMode.Clamp,
        ),
      );
      const rr = Skia.RRectXY(
        Skia.XYWHRect(fr / 2, fr / 2, W - fr, H - fr),
        Math.max(cr - fr / 2, 2),
        Math.max(cr - fr / 2, 2),
      );
      c.drawRRect(rr, fp);
    }

    // ── bk-refl: 斜め147°の反射帯（screen合成） ──
    {
      const rad = (147 * Math.PI) / 180;
      const dir = { x: Math.sin(rad), y: -Math.cos(rad) }; // CSSのgradient角は上=0°時計回り
      const L = Math.abs(dir.x) * W + Math.abs(dir.y) * H;
      const cxm = W / 2;
      const cym = H / 2;
      const start = { x: cxm - (dir.x * L) / 2, y: cym - (dir.y * L) / 2 };
      const end = { x: cxm + (dir.x * L) / 2, y: cym + (dir.y * L) / 2 };
      const pos = 0.7;
      const bw = 0.16;
      const i0 = 0.3;
      const rp = Skia.Paint();
      rp.setBlendMode(BlendMode.Screen);
      rp.setShader(
        Skia.Shader.MakeLinearGradient(
          start,
          end,
          [
            Skia.Color('rgba(245,250,255,0)'),
            Skia.Color(`rgba(245,250,255,${(i0 * 0.45).toFixed(3)})`),
            Skia.Color(`rgba(245,250,255,${i0})`),
            Skia.Color(`rgba(245,250,255,${(i0 * 0.45).toFixed(3)})`),
            Skia.Color('rgba(245,250,255,0)'),
          ],
          [pos - bw, pos - bw * 0.45, pos, pos + bw * 0.45, pos + bw],
          TileMode.Clamp,
        ),
      );
      c.drawRect(Skia.XYWHRect(0, 0, W, H), rp);
    }

    // ── シアンの内側フレネル光（inset 0 0 26px / 8px） ──
    {
      const glow = (blurPx: number, alpha: number) => {
        const gp = Skia.Paint();
        gp.setStyle(PaintStyle.Stroke);
        gp.setStrokeWidth(blurPx * f);
        gp.setColor(Skia.Color(`rgba(117,201,230,${alpha})`));
        gp.setMaskFilter(Skia.MaskFilter.MakeBlur(BlurStyle.Normal, (blurPx / 2) * f, true));
        const cr = 0.085 * W;
        c.drawRRect(Skia.RRectXY(Skia.XYWHRect(0, 0, W, H), cr, cr), gp);
      };
      glow(26, 0.28);
      glow(8, 0.154);
    }

    snapshot = surface.makeImageSnapshot();
    const img = snapshot;
    const px = img.readPixels(0, 0);
    if (!px) return null;
    return { pixels: px instanceof Uint8Array ? px : new Uint8Array(px as ArrayLike<number>), width: W, height: H };
  } finally {
    snapshot?.dispose();
    surface.dispose();
  }
}
