// FLUX RING のオンボーディング（3枚）。初めて登録する人に出すほか、設定の「はじめての方へ」でも見られます。
// 1 世界は少し騒がしい → 2 静けさを手に入れるアプリ → 3 FLUX RING → 今ある登録・ログイン画面
// 今ある画面の上に重ねて置きます。3枚目の後に薄れて消え、下の画面がそのまま現れます。
import { GLView, type ExpoWebGLRenderingContext } from 'expo-gl';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo, Animated, AppState, Image, PanResponder, Platform, Pressable, StyleSheet, Text, View,
  type LayoutChangeEvent,
} from 'react-native';
import { COPY, FONTS, LOGO, NOISE, RING, SKY, TIME, UI, layout, type Layout } from './config';
import { clamp, createScene, mix, smooth, type Frame, type Scene } from './scene';
import { useNoise } from './useNoise';

export type OnboardingProps = {
  /** 画面の上下の安全な余白（useSafeAreaInsets() の値をそのまま渡す） */
  insets: { top: number; bottom: number };
  /** 消え終わった時に一度だけ呼ばれます。ここで、この部品を外してください */
  onDone: () => void;
  /** 上に別の画面を重ねている間は true。描画と音を止めます */
  paused?: boolean;
  /** 曲の再生中に開いた時は true。ホワイトノイズを鳴らさず、音の印も出しません */
  silent?: boolean;
  /** 照合用：この状態で止めて描く。製品では渡しません */
  freeze?: Partial<Frame>;
};

const easeInOut = (k: number) => (k < 0.5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2);
const easeOut = (k: number) => 1 - (1 - k) ** 3;

const titles = [COPY.page1, COPY.page2, COPY.page3];

/** 読み上げ中：ページが替わったら、新しい文を読む */
function say(text: string) {
  if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true });
  else AccessibilityInfo.announceForAccessibility(text);
}

export default function Onboarding(props: OnboardingProps) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    if (w > 0 && h > 0) setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
  }, []);
  return (
    <View style={styles.root} onLayout={onLayout}>
      {size ? <Screen {...props} size={size} /> : null}
    </View>
  );
}

function Screen({ size, insets, paused = false, silent = false, freeze, onDone }: OnboardingProps & { size: { w: number; h: number } }) {
  const L = useMemo(() => layout(size.w, size.h, insets.top, insets.bottom), [size.w, size.h, insets.top, insets.bottom]);
  const sky = L.tablet ? SKY.tablet : SKY.phone;
  const noise = useNoise();
  const [page, setPage] = useState(0);
  const [muted, setMuted] = useState(silent);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const failedRef = useRef(false);

  // 毎コマ変わる値。画面の作り直しを起こさないよう、state には入れない
  const now = useRef({
    p: 0, open: 0, ring: 0, wave: 0, sky: 0, swell: 0,
    stay: 0, hold: false, drag: null as number | null, page: 0,
    move: null as null | { from: number; to: number; t: number; d: number; ease: (k: number) => number },
    cut: null as null | { to: number; t: number },
    reduced: false, reader: false, muted: silent, done: false, front: true,
    waveAt: 0, waited: 0, read: 0,
  }).current;
  const live = useRef({ L, paused, freeze, onDone });
  live.current = { L, paused, freeze, onDone };
  const turn = useRef(0);
  const scene = useRef<Scene | null>(null);
  const a = useRef({
    text1: new Animated.Value(0), x1: new Animated.Value(0), text2: new Animated.Value(0), x2: new Animated.Value(0),
    all: new Animated.Value(1), dots: new Animated.Value(0),
    veil: new Animated.Value(1), ring: new Animated.Value(0),
  }).current;
  const sent = useRef(new Map<Animated.Value, number>()).current;
  const put = (v: Animated.Value, x: number) => {
    const last = sent.get(v);
    if (last === undefined || Math.abs(last - x) > 0.001) {
      sent.set(v, x);
      v.setValue(x);
    }
  };

  // iPad の画面分割などで大きさの区分が変わると、描く面も作り直される。新しい面の準備が済むまで描かない
  const tablet = useRef(L.tablet);
  if (tablet.current !== L.tablet) {
    tablet.current = L.tablet;
    turn.current += 1;
    scene.current = null;
    now.waited = 0;
  }

  /** 描けない端末、準備が終わらない端末では、止まった夜空と、環とロゴの絵で進める */
  const fail = useCallback((why: unknown) => {
    if (failedRef.current) return;
    console.warn('[Onboarding] GL', why);
    failedRef.current = true;
    turn.current += 1; // 準備の途中なら、その結果は使わない
    scene.current = null;
    setFailed(true);
    setReady(true);
  }, []);

  // ---------------------------------------------------------------- 送り
  const go = useCallback((to: number, seconds?: number) => {
    const next = clamp(to, 0, 3);
    now.stay = 0;
    const end = now.reduced ? 0.9 : seconds ? TIME.settleEnd : TIME.move[2];
    if (next === 3) noise.fadeTo(0, Math.min(NOISE.fade.leave, end)); // 画面が消えるまでに、音も消え切る
    else if (!now.muted && next === now.page) noise.fadeTo(NOISE.volume[next]!, NOISE.fade.page); // 終わりかけて戻った時
    if (now.reduced && next === 3) {
      now.move = { from: now.p, to: 3, t: 0, d: end, ease: (k) => k }; // 濃さだけで、今ある画面へ
      return;
    }
    if (now.reduced) {
      if (next !== Math.round(now.p)) now.cut = { to: next, t: 0 }; // 動かさず、暗転でつなぐ
      return;
    }
    const step = Math.min(2, Math.min(next, Math.round(now.p)));
    now.move = { from: now.p, to: next, t: 0, d: seconds ? (next === 3 ? end : seconds) : TIME.move[step]!, ease: seconds ? easeOut : easeInOut };
  }, [noise, now]);

  const next = useCallback(() => {
    if (now.move || now.cut || now.done || live.current.paused) return;
    now.hold = false;
    go(Math.round(now.p) + 1);
  }, [go, now]);

  /** 引いている途中で、ほかの操作や一時停止に中断された時：送らずに、元のページへ戻す */
  const cancel = useCallback(() => {
    if (now.drag === null) return;
    if (!now.reduced) now.move = { from: now.p, to: now.drag, t: 0, d: TIME.settle, ease: easeOut };
    now.drag = null;
    if (!now.muted && !live.current.paused) noise.fadeTo(NOISE.volume[now.page]!, NOISE.fade.page);
  }, [noise, now]);

  const pan = useMemo(() => {
    // 動きを減らす設定では、替わっている途中に新しい操作を受けない（途中の濃さで止まるのを防ぐ）
    const free = () => !now.done && !live.current.paused && !(now.reduced && (now.move || now.cut));
    const isSwipe = (_: unknown, g: { dx: number; dy: number }) => free() && Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy) * 1.3;
    const end = (_: unknown, g: { dx: number; vx: number }) => {
      if (now.drag === null) return;
      const from = now.drag;
      now.drag = null;
      const far = Math.abs(g.dx) > live.current.L.W * 0.2 || Math.abs(g.vx) > 0.35;
      const to = clamp(from + (far ? (g.dx < 0 ? 1 : -1) : 0), 0, 3);
      now.hold = to < from; // 戻った時は、次へ進むまで自動で送らない
      go(to, TIME.settle);
    };
    return PanResponder.create({
      onMoveShouldSetPanResponder: isSwipe,
      onMoveShouldSetPanResponderCapture: isSwipe,
      onPanResponderGrant: () => {
        now.move = null;
        now.drag = Math.round(now.p);
      },
      onPanResponderMove: (_, g) => {
        if (now.drag !== null && !now.reduced) now.p = clamp(now.drag - g.dx / live.current.L.W, 0, 3);
      },
      onPanResponderRelease: end,
      onPanResponderTerminate: cancel,
    });
  }, [go, cancel, now]);

  // ---------------------------------------------------------------- 端末の設定
  useEffect(() => {
    let alive = true;
    const reduce = (v: boolean) => { if (alive) now.reduced = v; };
    const reader = (v: boolean) => { if (alive) now.reader = v; };
    AccessibilityInfo.isReduceMotionEnabled().then(reduce, () => {});
    // Web（照合用）は、読み上げが無くても true を返すので見ない
    if (Platform.OS !== 'web') AccessibilityInfo.isScreenReaderEnabled().then(reader, () => {});
    const subs = [
      AccessibilityInfo.addEventListener('reduceMotionChanged', reduce),
      AccessibilityInfo.addEventListener('screenReaderChanged', reader),
    ];
    return () => {
      alive = false;
      subs.forEach((s) => s.remove());
    };
  }, [now]);

  // ---------------------------------------------------------------- 音
  const setMute = useCallback((m: boolean) => {
    now.muted = m;
    setMuted(m);
    if (m) noise.fadeTo(0, NOISE.fade.mute);
    else if (!live.current.paused && !now.done && now.move?.to !== 3) {
      noise.start();
      noise.fadeTo(NOISE.volume[now.page]!, NOISE.fade.unmute);
    }
  }, [noise, now]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      now.front = s === 'active';
      // 裏へ回ったら止める。戻っても、勝手には鳴らさない（右上の印で戻せる）
      if (s === 'background') {
        noise.stop();
        now.muted = true;
        setMuted(true);
      }
    });
    return () => sub.remove();
  }, [noise, now]);

  useEffect(() => {
    if (!ready || freeze) return;
    if (paused) {
      cancel();
      noise.fadeTo(0, NOISE.fade.leave);
    } else if (now.move?.to === 3) noise.fadeTo(0, Math.min(NOISE.fade.leave, now.move.d - now.move.t)); // 残りの時間で消し切る
    else if (!now.muted && !now.done) {
      noise.start();
      noise.fadeTo(NOISE.volume[now.page]!, NOISE.fade.in);
    }
  }, [ready, paused, freeze, noise, cancel, now]);
  useEffect(() => () => noise.stop(), [noise]);

  // ---------------------------------------------------------------- 毎コマ
  useEffect(() => {
    let id = 0;
    let last = 0;
    const frame = (ms: number) => {
      id = requestAnimationFrame(frame);
      const t = ms / 1000;
      const gap = last ? Math.min(1, t - last) : 0;
      const dt = Math.min(0.05, gap);
      last = t;
      const { L: l, paused: stop, freeze: still } = live.current;
      noise.tick(dt);
      if (!now.front || stop) return; // 画面はすぐ止める。音だけは、上の tick で静かに消える
      if (!(scene.current || failedRef.current)) {
        now.waited += gap; // 重い端末でも、実際の秒数で数える
        if (now.waited > TIME.prepare) fail('準備の時間切れ');
        return;
      }

      if (now.move) {
        now.move.t += dt;
        const k = clamp(now.move.t / now.move.d);
        now.p = mix(now.move.from, now.move.to, now.move.ease(k));
        if (k >= 1) now.move = null;
      } else if (now.cut) {
        const c = now.cut;
        c.t += dt;
        if (c.t >= 0.3) now.p = c.to;
        put(a.veil, c.t < 0.3 ? c.t / 0.3 : clamp(1 - (c.t - 0.3) / 0.4));
        if (c.t >= 0.7) now.cut = null;
      } else if (!still) {
        const at = Math.round(now.p);
        if (now.drag !== null || at === 3 || now.done || now.hold || now.reader) now.stay = 0;
        else if ((now.stay += dt) > TIME.dwell[at]! + (now.reduced ? TIME.reducedExtra : 0)) go(at + 1);
      }

      now.open += dt;
      if (!now.cut) put(a.veil, 1 - smooth(now.open, 0, 0.5));
      if (now.p < 1.55) now.ring = 0;
      else if (now.p > 1.9 || now.ring > 0) now.ring += dt;
      now.wave += dt * (1 - 0.45 * smooth(now.p, 0.3, 1));
      now.sky += dt;
      now.swell += (swellAt(now, noise.position(), dt) - now.swell) * Math.min(1, dt * 1.1);
      if (still) Object.assign(now, still);
      const p = now.p;

      try {
        scene.current?.draw(l, now, t);
      } catch (e) {
        fail(e);
      }
      put(a.text1, smooth(now.open, TIME.text1[0], TIME.text1[1]) * (1 - smooth(p, 0.15, 0.6)));
      put(a.text2, smooth(p, 0.5, 0.98) * (1 - smooth(p, 1.08, 1.45)));
      put(a.x1, -p * l.W * 0.14);
      put(a.x2, (1 - p) * l.W * 0.14);
      put(a.all, 1 - smooth(p, 2.4, 3));
      put(a.dots, p);
      if (failedRef.current) put(a.ring, smooth(p, 1.6, 1.95) * (1 - smooth(p, 2.08, 2.5)));

      if (p >= 3 && now.drag === null && !now.move && !now.cut && !still && !now.done) {
        now.done = true;
        noise.stop();
        live.current.onDone();
        return;
      }
      const c = Math.min(2, Math.round(p));
      if (c !== now.page) {
        now.page = c;
        setPage(c);
        if (!now.muted) noise.fadeTo(NOISE.volume[c]!, NOISE.fade.page);
      }
      // 送りが決まってから読む。引いて戻した時は読まない
      if (c !== now.read && now.drag === null && !now.move && !now.cut) {
        now.read = c;
        if (now.reader) say(titles[c]!);
      }
    };
    id = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(id);
  }, [a, go, noise, now]); // eslint-disable-line react-hooks/exhaustive-deps

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const onContext = useCallback((g: ExpoWebGLRenderingContext) => {
    // 描く面が作り直された時は、前の面には描かない。面を外すと、絵やシェーダーは expo-gl が一緒に片づける
    const mine = ++turn.current;
    scene.current = null;
    const valid = () => alive.current && mine === turn.current && !failedRef.current;
    createScene(g, sky, valid).then(
      (s) => {
        if (!s || !valid()) return;
        scene.current = s;
        setReady(true);
      },
      (e) => {
        if (valid()) fail(e);
      },
    );
  }, [sky, fail]);

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.back, { opacity: a.all }]} {...pan.panHandlers}>
      <Image source={sky.still} style={styles.still} resizeMode="cover" />
      {failed ? (
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: a.ring }]}>
          <Image source={RING.image} style={center(L, L.Ro * 2 * RING.boxRatio, L.Ro * 2 * RING.boxRatio)} />
          <Image source={UI.shade} style={{ ...center(L, L.logoWidth * 1.7, L.logoWidth * 0.5), resizeMode: 'stretch' }} />
          <Image source={LOGO.image} style={center(L, L.logoWidth, L.logoWidth * LOGO.aspect)} />
        </Animated.View>
      ) : (
        <GLView key={L.tablet ? 'tablet' : 'phone'} style={StyleSheet.absoluteFill} msaaSamples={0} onContextCreate={onContext} />
      )}

      <Title text={COPY.page1} size={L.h1} spacing={0.2} L={L} opacity={a.text1} x={a.x1} />
      <Title text={COPY.page2} size={L.h2} spacing={0.07} L={L} opacity={a.text2} x={a.x2} palt />

      {/* 画面に触れると先へ。読み上げでは「文。次へ」のボタンになる */}
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={next}
        accessibilityRole="button"
        accessibilityLabel={titles[page]}
        accessibilityHint="次へ進みます"
      />

      <View style={[styles.dots, { top: L.dotsY }]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {[0, 1, 2].map((i) => {
          const r = { inputRange: [i - 1, i, i + 1], extrapolate: 'clamp' as const };
          return (
            <Animated.View
              key={i}
              style={[styles.dot, {
                width: a.dots.interpolate({ ...r, outputRange: [6, 22, 6] }),
                opacity: a.dots.interpolate({ ...r, outputRange: [0.55, 1, 0.55] }),
                backgroundColor: a.dots.interpolate({ ...r, outputRange: ['#8D99C4', '#CFEBFA', '#8D99C4'] }),
              }]}
            />
          );
        })}
      </View>

      {silent ? null : (
        <Pressable
          style={[styles.mute, { top: L.muteTop }]}
          onPress={() => setMute(!now.muted)}
          accessibilityRole="button"
          accessibilityLabel={muted ? '音を出す' : '音を消す'}
        >
          <Image source={muted ? UI.soundOff : UI.soundOn} style={styles.muteIcon} />
        </Pressable>
      )}
      <Animated.View style={[StyleSheet.absoluteFill, styles.veil, { opacity: a.veil }]} pointerEvents="none" />
    </Animated.View>
  );
}

/** 音に入っている波の、今の高さ（寄せる 34%、引く 66%）。音が鳴っていない時も、同じ波で動かす */
function swellAt(s: { waveAt: number }, position: number | null, dt: number) {
  const total = NOISE.waves.reduce((x, w) => x + w[0], 0);
  s.waveAt = position ?? s.waveAt + dt;
  let t = s.waveAt % total;
  for (const [length, height] of NOISE.waves) {
    if (t < length) {
      const k = t / length;
      return height * (k < 0.34 ? smooth(k, 0, 0.34) : 1 - smooth(k, 0.34, 1));
    }
    t -= length;
  }
  return 0;
}

const center = (L: Layout, w: number, h: number) =>
  ({ position: 'absolute', width: w, height: h, left: (L.W - w) / 2, top: L.cy - h / 2, resizeMode: 'contain' }) as const;

// かなの字間を詰める値（1em に対する割合）。書体が持つ詰めの情報を、字ごとの字間に直したもの
const PALT: Record<string, readonly [number, number]> = {
  け: [-0.022, -0.062], さ: [-0.043, -0.132], で: [-0.015, -0.054], に: [0.008, -0.022], の: [-0.004, -0.015], る: [-0.058, -0.147], れ: [0.023, 0.026], を: [-0.022, -0.053], ア: [-0.040, -0.132], プ: [-0.048, -0.075], リ: [-0.119, -0.223],
};
function tight(text: string, size: number, spacing: number) {
  const chars = [...text];
  return chars.map((c, i) => {
    const mine = PALT[c]?.[1] ?? 0; // 送りの変化（左の詰めを含む）
    const left = PALT[c]?.[0] ?? 0;
    const nextLeft = PALT[chars[i + 1] ?? '']?.[0] ?? 0;
    return <Text key={i} style={{ letterSpacing: size * (spacing + mine - left + nextLeft) }}>{c}</Text>;
  });
}

type TitleProps = { text: string; size: number; spacing: number; L: Layout; opacity: Animated.Value; x: Animated.Value; palt?: boolean };
function Title({ text, size, spacing, L, opacity, x, palt }: TitleProps) {
  const h = size * 1.3;
  const shade = { w: Math.min(L.W * 1.32, 560), h: h * 2.7 };
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.title, { top: L.cy - h / 2, height: h, opacity, transform: [{ translateX: x }] }]}
    >
      <Image source={UI.shade} resizeMode="stretch" style={{ position: 'absolute', width: shade.w, height: shade.h, left: (L.W - shade.w) / 2, top: (h - shade.h) / 2 }} />
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={1.15}
        style={[styles.serif, { fontSize: size, lineHeight: h, letterSpacing: size * spacing, paddingLeft: size * spacing }]}
      >
        {palt ? tight(text, size, spacing) : text}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, overflow: 'hidden' },
  back: { backgroundColor: '#080D2A' },
  still: { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' },
  veil: { backgroundColor: '#080D2A' },
  title: { position: 'absolute', left: 0, right: 0, alignItems: 'center', justifyContent: 'center' },
  serif: {
    fontFamily: FONTS.serif, fontWeight: 'normal', color: '#F3F4FB', textAlign: 'center', includeFontPadding: false,
    textShadowColor: 'rgba(6,10,36,0.75)', textShadowRadius: 18, textShadowOffset: { width: 0, height: 0 },
  },
  dots: { position: 'absolute', left: 0, right: 0, height: 6, flexDirection: 'row', justifyContent: 'center', gap: 10 },
  dot: { height: 6, borderRadius: 3 },
  mute: { position: 'absolute', right: 8, width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  muteIcon: { width: 20, height: 20 },
});
