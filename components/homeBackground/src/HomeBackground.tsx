/**
 * FLUX RING ホーム画面の背景
 *
 * 星雲の動画 1 本と、星の画像を重ねて動かすだけの部品です。
 * 色・位置・速さは素材と対になっているので、数値を変えないでください。
 * 使い方と注意は「必ずお読みください.md」にあります。
 *
 * 依存：expo-video（動画）。星の動きは React Native 標準の Animated（native driver）。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Easing,
  Image,
  LayoutChangeEvent,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { BackgroundSet, Twinkle, phone, tablet } from './homeBackgroundAssets';

/** 星が流れる速さ（pt/秒）。HP と同じ値 */
const DRIFT_PT_PER_SEC = 0.17;
/** 瞬く星の画像の一辺（pt） */
const TWINKLE_SIZE = 24;

type Props = {
  /** ホーム画面が見えている間だけ true。false の間は動画と星を止めます（発熱対策） */
  active?: boolean;
  /** true で動きを止め、静止画 1 枚にします（省電力モードの時など） */
  forceStill?: boolean;
  /** 'phone' | 'tablet' を固定したい時だけ指定。省略時は画面の大きさから選びます */
  variant?: 'phone' | 'tablet';
};

// ---- 瞬きの透明度（1 周 = 0→1）。HP の cubic-bezier(0.42, 0, 0.58, 1) を表に焼いたもの ----
const STEPS = 200;
function bezierEase(x: number): number {
  let lo = 0;
  let hi = 1;
  let m = 0.5;
  for (let i = 0; i < 40; i++) {
    m = (lo + hi) / 2;
    const bx = 3 * (1 - m) * (1 - m) * m * 0.42 + 3 * (1 - m) * m * m * 0.58 + m * m * m;
    if (bx < x) lo = m;
    else hi = m;
  }
  return 3 * (1 - m) * m * m + m * m * m;
}
function lerpKeys(p: number, keys: [number, number][]): number {
  for (let i = 1; i < keys.length; i++) {
    if (p <= keys[i][0]) {
      const [x0, y0] = keys[i - 1];
      const [x1, y1] = keys[i];
      return y0 + ((y1 - y0) * (p - x0)) / (x1 - x0);
    }
  }
  return keys[keys.length - 1][1];
}
const EASED = Array.from({ length: STEPS + 1 }, (_, i) => bezierEase(i / STEPS));
const INPUT = Array.from({ length: STEPS + 1 }, (_, i) => i / STEPS);
function twinkleOutput(min: number): number[] {
  const keys: [number, number][] = [
    [0, 1],
    [0.3, min],
    [0.55, 0.85],
    [0.78, min * 1.3],
    [1, 1],
  ];
  return EASED.map((p) => lerpKeys(p, keys));
}

/** 0→1 を繰り返す時計。止めた位置から再開できます（3 つの層の時刻をそろえるため） */
class LoopClock {
  value: Animated.Value;
  private durationMs: number;
  private running: Animated.CompositeAnimation | null = null;
  constructor(durationMs: number, start: number) {
    this.durationMs = durationMs;
    this.value = new Animated.Value(start);
  }
  start() {
    this.value.stopAnimation((v) => {
      const from = v >= 1 || v < 0 ? 0 : v;
      this.value.setValue(from);
      this.running = Animated.timing(this.value, {
        toValue: 1,
        duration: (1 - from) * this.durationMs,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      });
      this.running.start(({ finished }) => {
        if (!finished) return;
        this.value.setValue(0);
        this.running = Animated.loop(
          Animated.timing(this.value, {
            toValue: 1,
            duration: this.durationMs,
            easing: Easing.linear,
            useNativeDriver: true,
            isInteraction: false,
          }),
        );
        this.running.start();
      });
    });
  }
  stop() {
    this.running?.stop();
    this.running = null;
    this.value.stopAnimation();
  }
}

function pickSet(w: number, h: number, variant?: 'phone' | 'tablet'): BackgroundSet {
  if (variant) return variant === 'tablet' ? tablet : phone;
  // 短い辺が 600pt 以上で横長ならタブレット用。それ以外はスマホ用
  return Math.min(w, h) >= 600 && w > h ? tablet : phone;
}

export default function HomeBackground({ active = true, forceStill = false, variant }: Props) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion).catch(() => {});
    const a = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    const b = AppState.addEventListener('change', (s) => setForeground(s === 'active'));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (!size || size.w !== width || size.h !== height) setSize({ w: width, h: height });
  };

  const still = forceStill || reduceMotion;
  let body: React.ReactNode = null;
  if (size) {
    const set = pickSet(size.w, size.h, variant);
    // 基準の大きさの入れ物ごと、画面を覆う倍率で拡大縮小する（動画と星をずらさないため）
    const scale = Math.max(size.w / set.width, size.h / set.height);
    body = (
      <View
        style={{
          position: 'absolute',
          width: set.width,
          height: set.height,
          left: (size.w - set.width) / 2,
          top: (size.h - set.height) / 2,
          transform: [{ scale }],
        }}
      >
        {/* 時刻 0 の絵。動画の 1 コマ目が出るまでと、動きを止める時に見える */}
        <Image source={set.still} style={{ width: set.width, height: set.height }} fadeDuration={0} />
        {/* still の時は Moving を外す＝プレーヤーが解放され、アニメーションも止まる */}
        {!still && <Moving key={set === tablet ? 't' : 'p'} set={set} playing={active && foreground} />}
      </View>
    );
  }
  return (
    <View style={styles.root} pointerEvents="none" onLayout={onLayout}>
      {body}
    </View>
  );
}

function Moving({ set, playing }: { set: BackgroundSet; playing: boolean }) {
  // iOS は HEVC（10bit）。Android は端末差が大きいので H.264。HEVC で失敗したら H.264 に替える
  const [useH264, setUseH264] = useState(Platform.OS !== 'ios');
  const [videoShown, setVideoShown] = useState(false);
  const player = useVideoPlayer(useH264 ? set.videoH264 : set.videoHevc, (p) => {
    p.loop = true;
    p.muted = true;
    p.volume = 0;
    // 必須：アプリの音・他のアプリの音を止めない
    p.audioMixingMode = 'mixWithOthers';
    p.staysActiveInBackground = false;
    p.showNowPlayingNotification = false;
    p.keepScreenOnWhilePlaying = false;
  });

  useEffect(() => {
    const sub = player.addListener('statusChange', ({ status }) => {
      if (status === 'error') setUseH264(true);
    });
    return () => sub.remove();
  }, [player]);

  const drift = useMemo(() => new LoopClock((set.width / DRIFT_PT_PER_SEC) * 1000, 0), [set]);
  const clocks = useMemo(
    () => set.twinkles.map((t) => new LoopClock(t.period * 1000, (t.phase / t.period) % 1)),
    [set],
  );

  // 動画は見えている間だけ再生する
  useEffect(() => {
    if (playing) player.play();
    else player.pause();
  }, [playing, player]);

  // 星は、動画の 1 コマ目が出た時から一緒に動かし、一緒に止める（3 つの層の時刻をそろえる）
  useEffect(() => {
    if (!(playing && videoShown)) return;
    drift.start();
    clocks.forEach((c) => c.start());
    return () => {
      drift.stop();
      clocks.forEach((c) => c.stop());
    };
  }, [playing, videoShown, drift, clocks]);

  const translateX = drift.value.interpolate({ inputRange: [0, 1], outputRange: [0, -set.width] });
  const full = { width: set.width, height: set.height };

  return (
    <View style={StyleSheet.absoluteFill}>
      <VideoView
        player={player}
        style={[styles.abs, full]}
        contentFit="fill"
        nativeControls={false}
        allowsPictureInPicture={false}
        onFirstFrameRender={() => setVideoShown(true)}
      />
      {/* 星は静止画（星入り）と二重にならないよう、動画が出てから見せる */}
      <Image source={set.starsFixed} style={[styles.abs, full, { opacity: videoShown ? 1 : 0 }]} fadeDuration={0} />
      <Animated.View
        style={[
          styles.abs,
          { width: set.width * 2, height: set.height, opacity: videoShown ? 1 : 0, transform: [{ translateX }] },
        ]}
      >
        {[0, set.width].map((off) => (
          <React.Fragment key={off}>
            <Image source={set.starsDrift} style={[styles.abs, full, { left: off }]} fadeDuration={0} />
            {set.twinkles.map((t: Twinkle, i) => (
              <Animated.Image
                key={i}
                source={t.source}
                fadeDuration={0}
                style={[
                  styles.abs,
                  {
                    left: t.left + off,
                    top: t.top,
                    width: TWINKLE_SIZE,
                    height: TWINKLE_SIZE,
                    opacity: clocks[i].value.interpolate({ inputRange: INPUT, outputRange: twinkleOutput(t.min) }),
                  },
                ]}
              />
            ))}
          </React.Fragment>
        ))}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, overflow: 'hidden', backgroundColor: '#080D2A' },
  abs: { position: 'absolute', left: 0, top: 0 },
});
