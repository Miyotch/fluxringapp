// FluxRing の文字のルール（第2版）。最終更新日：2026-12-30
// アプリの文字は <Text> の代わりに <AppText kind="…"> で出します。
import React from 'react';
import { Text, useWindowDimensions, type TextProps, type TextStyle } from 'react-native';

/** 名前はフォントのファイル名と同じ。iPhone でも Android でも、この名前で出ます。 */
export const fonts = {
  sans: 'NotoSansJP-Regular',
  sansMedium: 'NotoSansJP-Medium',
  serif: 'NotoSerifJP-Regular',
  spectral: 'Spectral-Regular',
  spectralMedium: 'Spectral-Medium',
} as const;

type Rule = {
  font: string;
  /** スマホ：[文字の大きさ, 行の高さ]（pt） */
  phone: readonly [number, number];
  /** iPad・タブレット：[文字の大きさ, 行の高さ]（pt） */
  tablet: readonly [number, number];
  /** 字間。文字の大きさに対する割合（em） */
  spacing: number;
  color: string;
  /** 端末の設定で文字を大きくした時の、拡大の上限（倍） */
  maxScale: number;
  /** 最大の行数。0 は制限なし */
  lines: number;
};

export const textRules = {
  /** 曲名（主役）：ホーム、再生画面、購入の画面 */
  songTitle: { font: fonts.serif, phone: [22, 32], tablet: [26, 38], spacing: 0.03, color: '#ECEEF7', maxScale: 1.35, lines: 2 },
  /** 曲名（一覧）：プレイリスト、カード一覧 */
  songTitleList: { font: fonts.serif, phone: [17, 26], tablet: [19, 28], spacing: 0.03, color: '#ECEEF7', maxScale: 1.5, lines: 1 },
  /** 画面の題：プレイリスト、設定などの一番上 */
  screenTitle: { font: fonts.sansMedium, phone: [22, 32], tablet: [26, 38], spacing: 0.02, color: '#ECEEF7', maxScale: 1.35, lines: 1 },
  /** 見出し：画面の中の区切り、シートの題 */
  sectionTitle: { font: fonts.sansMedium, phone: [16, 24], tablet: [18, 26], spacing: 0.03, color: '#ECEEF7', maxScale: 1.5, lines: 2 },
  /** 本文・項目：設定の項目、ストーリー、お知らせ */
  body: { font: fonts.sans, phone: [16, 26], tablet: [17, 28], spacing: 0.02, color: '#D6DCF2', maxScale: 2, lines: 0 },
  /** ボタン：画像でないボタン全般 */
  button: { font: fonts.sansMedium, phone: [14, 20], tablet: [15, 22], spacing: 0.05, color: '#ECEEF7', maxScale: 1.5, lines: 1 },
  /** 補足：合計、説明、日付 */
  sub: { font: fonts.sans, phone: [13, 20], tablet: [14, 22], spacing: 0.02, color: '#B4BCE0', maxScale: 1.75, lines: 0 },
  /** 時間：曲の長さ、再生時間 */
  time: { font: fonts.sans, phone: [13, 20], tablet: [14, 22], spacing: 0.02, color: '#B4BCE0', maxScale: 1.5, lines: 1 },
  /** 作家名・小さな名札：作家名、「スリープタイマー」 */
  meta: { font: fonts.sans, phone: [12, 18], tablet: [13, 20], spacing: 0.04, color: '#B4BCE0', maxScale: 1.75, lines: 1 },
  /** 番号：No.001 */
  serial: { font: fonts.sans, phone: [11, 16], tablet: [12, 18], spacing: 0.04, color: '#A2A8D3', maxScale: 1.75, lines: 1 },
  /** タブ：フッターの4つ */
  tab: { font: fonts.sansMedium, phone: [11, 14], tablet: [12, 16], spacing: 0.02, color: '#A2A8D3', maxScale: 1.2, lines: 1 },
  /** 金額：購入の画面 */
  price: { font: fonts.spectralMedium, phone: [34, 42], tablet: [40, 50], spacing: 0, color: '#ECEEF7', maxScale: 1.35, lines: 1 },
  /** スリープタイマー：残り時間 */
  timer: { font: fonts.spectral, phone: [37, 46], tablet: [44, 54], spacing: 0, color: '#ECEEF7', maxScale: 1.35, lines: 1 },
} as const satisfies Record<string, Rule>;

export type TextKind = keyof typeof textRules;

/** 部品を使えない所（タブ、画面の題、入力欄）へ、同じルールを渡すための関数 */
export function textStyle(kind: TextKind, isTablet = false): TextStyle {
  const rule: Rule = textRules[kind];
  const [fontSize, lineHeight] = isTablet ? rule.tablet : rule.phone;
  return {
    fontFamily: rule.font,
    // 太さと斜体はフォントのファイルで決まります。端末が字を太らせるのを防ぎます。
    fontWeight: 'normal',
    fontStyle: 'normal',
    fontSize,
    lineHeight,
    letterSpacing: Math.round(fontSize * rule.spacing * 100) / 100,
    color: rule.color,
    // Android が文字の上下に足す余白を消し、iPhone と高さをそろえます。
    includeFontPadding: false,
  };
}

/** 画面の短い辺が 600pt 以上ならタブレット */
export function useIsTablet() {
  const { width, height } = useWindowDimensions();
  return Math.min(width, height) >= 600;
}

export type AppTextProps = TextProps & {
  kind?: TextKind;
  /** ルールと違う色が要る時だけ（選択中、押せない時など） */
  color?: string;
};

export function AppText({ kind = 'body', color, style, ...rest }: AppTextProps) {
  const isTablet = useIsTablet();
  const rule: Rule = textRules[kind];
  return (
    <Text
      maxFontSizeMultiplier={rule.maxScale}
      numberOfLines={rule.lines || undefined}
      {...rest}
      // ルールを後に置くので、style に古い文字の指定が残っていても、ルールが勝ちます。
      style={[style, textStyle(kind, isTablet), color ? { color } : null]}
    />
  );
}

/** 金額。ストアから取得した価格の文字（"¥2,500" など）を、そのまま渡します。 */
export function AppPrice({ value, ...rest }: Omit<AppTextProps, 'kind' | 'children'> & { value: string }) {
  const isTablet = useIsTablet();
  const size = textRules.price[isTablet ? 'tablet' : 'phone'][0];
  // Android のストアは全角の「￥」を返すことがあり、Spectral に字がないので半角に直します。
  const price = value.replace('\uFFE5', '¥');
  const [, symbol, amount] = /^(\D*)(.*)$/s.exec(price) ?? ['', '', price];
  return (
    <AppText {...rest} kind="price" accessibilityLabel={rest.accessibilityLabel ?? price}>
      {symbol.trim() ? (
        <Text style={{ fontSize: Math.round(size * 0.7) }}>
          {symbol.trim().slice(0, -1)}
          <Text style={{ letterSpacing: 3 }}>{symbol.trim().slice(-1)}</Text>
        </Text>
      ) : null}
      {amount}
    </AppText>
  );
}
