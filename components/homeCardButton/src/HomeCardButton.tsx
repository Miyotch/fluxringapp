import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, Platform, Pressable, StyleSheet } from 'react-native';

type Props = {
  /** 未購入 'buy'（購入する）／購入済み 'list'（マイリストへ） */
  state: 'buy' | 'list';
  /** buy：価格を提示する購入画面を開く。list：マイリストへ移る */
  onPress: () => void;
  /** ホームが見えていて、アプリが前面にある間だけ true。false の間は呼吸を止める（発熱対策） */
  active: boolean;
  /** 購入済みかを確認している間、購入の処理中は true */
  disabled?: boolean;
  /** iPad など横長のタブレットは 'tablet' */
  variant?: 'phone' | 'tablet';
};

const BLEED = 28; // 画像は、影と光のぶん四方に 28pt の余白を含む
const SIZE = { phone: { w: 160, h: 44 }, tablet: { w: 188, h: 48 } };
const IMG = {
  phone: {
    base: require('../assets/buy_base_phone.png'),
    glow: require('../assets/buy_glow_phone.png'),
    label: require('../assets/buy_label_phone.png'),
    list: require('../assets/list_phone.png'),
  },
  tablet: {
    base: require('../assets/buy_base_tablet.png'),
    glow: require('../assets/buy_glow_tablet.png'),
    label: require('../assets/buy_label_tablet.png'),
    list: require('../assets/list_tablet.png'),
  },
};

/** 続けて押しても、画面が二重に開かないようにする時間 */
const PRESS_LOCK_MS = 800;
/** 「購入する」から「マイリストへ」に替わる時間。この間は押しても反応しない */
const SWAP_MS = 450;
/** 呼吸：光の画像の濃さ。8秒で一往復（明るくなる 3.36秒、沈む 4.64秒） */
const GLOW = { min: 0.5, max: 0.9, rest: 0.78, inMs: 3360, outMs: 4640 };
const PRESS = Easing.bezier(0.2, 0.7, 0.2, 1);
const BREATH = Easing.bezier(0.45, 0, 0.55, 1);

export default function HomeCardButton({ state, onPress, active, disabled = false, variant = 'phone' }: Props) {
  const { w, h } = SIZE[variant];
  const src = IMG[variant];
  const owned = useRef(new Animated.Value(state === 'list' ? 1 : 0)).current;
  const glow = useRef(new Animated.Value(GLOW.rest)).current;
  const scale = useRef(new Animated.Value(1)).current;
  const [reduced, setReduced] = useState(true); // 設定が読めるまでは動かさない
  const lockedUntil = useRef(0);
  const shownState = useRef(state);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => alive && setReduced(v));
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);

  // 購入が済んだら「マイリストへ」に替わる
  useEffect(() => {
    if (shownState.current !== state) {
      shownState.current = state;
      lockedUntil.current = Date.now() + SWAP_MS;
    }
    const a = Animated.timing(owned, { toValue: state === 'list' ? 1 : 0, duration: reduced ? 0 : SWAP_MS, useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [state, reduced, owned]);

  // 呼吸（「購入する」だけ）
  useEffect(() => {
    const to = (toValue: number, duration: number) => Animated.timing(glow, { toValue, duration, easing: BREATH, useNativeDriver: true });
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
        resetBeforeIteration: false, // 既定の true だと、一周ごとに初期値（rest）へ跳ねる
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

  const img = { position: 'absolute' as const, left: -BLEED, top: -BLEED, width: w + BLEED * 2, height: h + BLEED * 2 };
  const buyOpacity = owned.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });

  return (
    <Pressable
      onPress={handlePress}
      disabled={disabled}
      hitSlop={Platform.OS === 'android' ? 2 : 0} // Android は 48dp 以上にする
      onPressIn={() => press(0.97, 100)}
      onPressOut={() => press(1, 200)}
      accessibilityRole="button"
      accessibilityLabel={state === 'buy' ? '購入する' : 'マイリストへ'}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.center, { opacity: disabled ? 0.55 : pressed ? 0.88 : 1 }]}
    >
      <Animated.View style={{ width: w, height: h, transform: [{ scale }] }}>
        <Animated.View needsOffscreenAlphaCompositing style={[StyleSheet.absoluteFill, { opacity: buyOpacity }]}>
          <Image source={src.base} style={img} fadeDuration={0} />
          <Animated.Image source={src.glow} style={[img, { opacity: glow }]} fadeDuration={0} />
          <Image source={src.label} style={img} fadeDuration={0} />
        </Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: owned }]}>
          <Image source={src.list} style={img} fadeDuration={0} />
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({ center: { alignSelf: 'center' } });
