/**
 * UiText.tsx — 画面の文字を出す部品（AppText の薄い包み）
 * ------------------------------------------------------------------
 * 書体・大きさ・行の高さ・字間・色の決まりは、支給の AppText.tsx（第2版）にある。
 * ここは、既存の画面の書き方（style を配列で重ねて、選択中だけ色を変える など）のまま
 * 使えるようにするための包みで、決まりそのものは持たない。
 *
 *   ・style に color があるとき … 決まりと違う色が要る所（選択中・押せない・警告など）。
 *     その色を AppText の color として渡す
 *   ・style に color が無いとき … kind の決まりの色
 *   ・fontSize などを style に書いても効かない（AppText の決まりが勝つ）
 */

import React from 'react';
import { StyleSheet, TextInput, type ColorValue, type TextInputProps } from 'react-native';
import { AppText, textRules, textStyle, useIsTablet, type AppTextProps, type TextKind } from './AppText';

const asString = (c: ColorValue | undefined) => (typeof c === 'string' ? c : undefined);

export function UiText({ style, color, ...rest }: AppTextProps) {
  return <AppText {...rest} style={style} color={color ?? asString(StyleSheet.flatten(style)?.color)} />;
}

/** 1 行の高さ（端末の文字の拡大も込み）。文字の塊の高さを先に見積もる画面で使う */
export function lineOf(kind: TextKind, isTablet: boolean, fontScale: number): number {
  const rule = textRules[kind];
  return Math.ceil((isTablet ? rule.tablet : rule.phone)[1] * Math.min(Math.max(1, fontScale), rule.maxScale));
}

/** 入力欄。行の高さは付けない（iPhone で字が上下にずれるため。支給の説明書どおり） */
export const UiTextInput = React.forwardRef<TextInput, TextInputProps & { kind?: TextKind }>(
  function UiTextInput({ kind = 'body', style, ...rest }, ref) {
    const { lineHeight: _line, ...rule } = textStyle(kind, useIsTablet());
    const color = StyleSheet.flatten(style)?.color;
    return (
      <TextInput
        ref={ref}
        maxFontSizeMultiplier={textRules[kind].maxScale}
        {...rest}
        style={[style, rule, color ? { color } : null]}
      />
    );
  },
);
