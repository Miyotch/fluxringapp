/**
 * HomeCardButtonText.tsx — ホームのカード下のボタン（日本語以外）
 * ------------------------------------------------------------------
 * 支給部品 homeCardButton/src/HomeCardButton.tsx は字が画像に入っているため、日本語以外では
 * 説明書の指定どおり、字のない buy_base・buy_glow・list_body に字とアイコンを重ねる。
 * 大きさ・呼吸・押した時・切り替わりの値は支給部品と同じ。支給部品が更新されたら、ここも合わせる。
 * アイコン: Phosphor Icons Regular（MIT。homeCardButton/LICENSE_phosphor.txt）
 */
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { fonts } from './text/AppText';

type Props = {
  state: 'buy' | 'list';
  buyLabel: string;
  listLabel: string;
  onPress: () => void;
  active: boolean;
  disabled?: boolean;
  variant?: 'phone' | 'tablet';
};

const BLEED = 28;
const SPEC = {
  phone: { w: 160, h: 44, buyFont: 14, listFont: 15.5, cart: 18, list: 19 },
  tablet: { w: 188, h: 48, buyFont: 15, listFont: 16.5, cart: 20, list: 21 },
};
const IMG = {
  phone: {
    base: require('./homeCardButton/assets/buy_base_phone.png'),
    glow: require('./homeCardButton/assets/buy_glow_phone.png'),
    list: require('./homeCardButton/assets/list_body_phone.png'),
  },
  tablet: {
    base: require('./homeCardButton/assets/buy_base_tablet.png'),
    glow: require('./homeCardButton/assets/buy_glow_tablet.png'),
    list: require('./homeCardButton/assets/list_body_tablet.png'),
  },
};
const CART =
  'M104,216a16,16,0,1,1-16-16A16,16,0,0,1,104,216Zm88-16a16,16,0,1,0,16,16A16,16,0,0,0,192,200ZM239.71,74.14l-25.64,92.28A24.06,24.06,0,0,1,191,184H92.16A24.06,24.06,0,0,1,69,166.42L33.92,40H16a8,8,0,0,1,0-16H40a8,8,0,0,1,7.71,5.86L57.19,64H232a8,8,0,0,1,7.71,10.14ZM221.47,80H61.64l22.81,82.14A8,8,0,0,0,92.16,168H191a8,8,0,0,0,7.71-5.86Z';
const LIST =
  'M80,64a8,8,0,0,1,8-8H216a8,8,0,0,1,0,16H88A8,8,0,0,1,80,64Zm136,56H88a8,8,0,0,0,0,16H216a8,8,0,0,0,0-16Zm0,64H88a8,8,0,0,0,0,16H216a8,8,0,0,0,0-16ZM44,52A12,12,0,1,0,56,64,12,12,0,0,0,44,52Zm0,64a12,12,0,1,0,12,12A12,12,0,0,0,44,116Zm0,64a12,12,0,1,0,12,12A12,12,0,0,0,44,180Z';

const PRESS_LOCK_MS = 800;
const SWAP_MS = 450;
const GLOW = { min: 0.5, max: 0.9, rest: 0.78, inMs: 3360, outMs: 4640 };
const PRESS = Easing.bezier(0.2, 0.7, 0.2, 1);
const BREATH = Easing.bezier(0.45, 0, 0.55, 1);

export default function HomeCardButtonText({
  state, buyLabel, listLabel, onPress, active, disabled = false, variant = 'phone',
}: Props) {
  const s = SPEC[variant];
  const src = IMG[variant];
  const owned = useRef(new Animated.Value(state === 'list' ? 1 : 0)).current;
  const glow = useRef(new Animated.Value(GLOW.rest)).current;
  const scale = useRef(new Animated.Value(1)).current;
  const [reduced, setReduced] = useState(true); // 設定が読めるまでは動かさない
  const lockedUntil = useRef(0);
  const shownState = useRef(state);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => alive && setReduced(v)).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (shownState.current !== state) {
      shownState.current = state;
      lockedUntil.current = Date.now() + SWAP_MS;
    }
    const a = Animated.timing(owned, { toValue: state === 'list' ? 1 : 0, duration: reduced ? 0 : SWAP_MS, useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [state, reduced, owned]);

  useEffect(() => {
    const to = (toValue: number, duration: number) =>
      Animated.timing(glow, { toValue, duration, easing: BREATH, useNativeDriver: true });
    if (state !== 'buy' || !active || disabled || reduced) {
      const a = to(GLOW.rest, reduced ? 0 : 600);
      a.start();
      return () => a.stop();
    }
    let loop: Animated.CompositeAnimation | undefined;
    const first = to(GLOW.min, 2000);
    first.start(({ finished }) => {
      if (!finished) return;
      loop = Animated.loop(Animated.sequence([to(GLOW.max, GLOW.inMs), to(GLOW.min, GLOW.outMs)]), {
        iterations: -1,
        resetBeforeIteration: false,
      });
      loop.start();
    });
    return () => {
      first.stop();
      loop?.stop();
    };
  }, [state, active, disabled, reduced, glow]);

  const press = (toValue: number, duration: number) =>
    Animated.timing(scale, { toValue, duration: reduced ? 0 : duration, easing: PRESS, useNativeDriver: true }).start();

  const handlePress = () => {
    const now = Date.now();
    if (now < lockedUntil.current) return;
    lockedUntil.current = now + PRESS_LOCK_MS;
    onPress();
  };

  const img = { position: 'absolute' as const, left: -BLEED, top: -BLEED, width: s.w + BLEED * 2, height: s.h + BLEED * 2 };
  const buyOpacity = owned.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });

  return (
    <Pressable
      onPress={handlePress}
      disabled={disabled}
      hitSlop={Platform.OS === 'android' ? 2 : 0}
      onPressIn={() => press(0.97, 100)}
      onPressOut={() => press(1, 200)}
      accessibilityRole="button"
      accessibilityLabel={state === 'buy' ? buyLabel : listLabel}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.center, { opacity: disabled ? 0.55 : pressed ? 0.88 : 1 }]}
    >
      <Animated.View style={{ width: s.w, height: s.h, transform: [{ scale }] }}>
        <Animated.View needsOffscreenAlphaCompositing style={[StyleSheet.absoluteFill, { opacity: buyOpacity }]}>
          <Image source={src.base} style={img} fadeDuration={0} />
          <Animated.Image source={src.glow} style={[img, { opacity: glow }]} fadeDuration={0} />
          <View style={styles.row}>
            <Svg width={s.cart} height={s.cart} viewBox="0 0 256 256"><Path d={CART} fill="#FFFFFF" /></Svg>
            <Text allowFontScaling={false} numberOfLines={1} style={[styles.buy, { fontSize: s.buyFont }]}>{buyLabel}</Text>
          </View>
        </Animated.View>
        <Animated.View needsOffscreenAlphaCompositing style={[StyleSheet.absoluteFill, { opacity: owned }]}>
          <Image source={src.list} style={img} fadeDuration={0} />
          <View style={styles.row}>
            <Svg width={s.list} height={s.list} viewBox="0 0 256 256"><Path d={LIST} fill="#BFE9F5" /></Svg>
            <Text allowFontScaling={false} numberOfLines={1} style={[styles.list, { fontSize: s.listFont }]}>{listLabel}</Text>
          </View>
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  center: { alignSelf: 'center' },
  row: { ...StyleSheet.absoluteFill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  buy: { color: '#FFFFFF', fontFamily: fonts.sansMedium, includeFontPadding: false },
  list: { color: '#F0F3FF', fontFamily: fonts.serif, includeFontPadding: false },
});
