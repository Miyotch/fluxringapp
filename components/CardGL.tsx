/**
 * CardGL.tsx — 実3D（WebGL）カード（v99-tsubasa 準拠 + シェーダーライティング）
 * ------------------------------------------------------------------
 * react-three-fiber（/native = expo-gl＝実 WebGL）で角丸（0.085w）の薄いカードを描く。
 *   ・表面: 作品画像＋GLSLライティング（拡散・フレネル・リム・傾きで動く光の帯）
 *           ＋ v99-tsubasa の重厚化オーバーレイ（面内減光・金の内枠ヘアライン・
 *           下端の内側シャドウ）。lib/cardShaders.ts の ART_FRAGMENT_SHADER。
 *           静止時は同じ絵を Skia（components/CardSurface.tsx）で重ねている
 *           ——フリップ中は GL 面が見えるので両方に同じ作図が要る
 *   ・側面: 暗色の削り出し金属（edgeLayer #7C889E→#1B2030）・厚み 8.5/188.6
 *   ・裏面: backStyle='aluminum' = GLSLで procedural に描く削り出しアルミ
 *           （ヘアライン異方性・疑似スカイ反射・二段スペキュラ）＋
 *           lib/cardBackTexture.ts の刻印テクスチャ（3層彫り込み陰影）を
 *           アルファ合成。lib/cardShaders.ts の ALUMINUM_FRAGMENT_SHADER
 *           backStyle='story' = 従来のフラットテクスチャ（現状呼び出し元
 *           なし・後方互換のため維持）
 *   ・落影: 2026-10-18 に撤去（岡さん指定）。輪郭は CardSurface の 1pt の縁取り
 * ジオメトリは 角丸Shape の表裏プレート＋ExtrudeGeometry の側面リング。
 *
 * 回転（トラックボール方式）:
 *   指の移動ベクトル (ddx, ddy) から回転軸 (ddy, ddx, 0) を毎フレーム求め、
 *   クォータニオンを世界座標系で前乗算。離すと慣性回転→指数減衰。
 *
 * 2つの使い方:
 *   ・プレイヤー: mode='spin'（常時回転・フリップなし・既定）
 *   ・ホーム    : mode='flip'。表面=タップで裏返し（回転不可・横ドラッグは
 *                 親の曲切替へ）、裏面=全方向回転可・再タップで表面へ。
 *                 フリップは quaternion のスラープ＋「少し浮く」スケール演出。
 *                 補間は経過時間駆動（constants/design-tokens.ts の FLIP_*）。
 *                 フレーム数に依存させると、タップ直後のヒッチ1回で 180° を
 *                 1フレームで飛び越して演出が消える（実測 dt≧111ms で発生）。
 *                 状態は内部完結（FlatList のセル再レンダーに依存しない）。
 *                 裏面の自由回転は、指を離すと重力オートリターン
 *                 （spin モードと同じ CARD_RETURN_STIFFNESS・約3秒）で
 *                 裏の定位置（Q_BACK）へ戻る。
 *
 * 入力:
 *   ・flip の表面 = 実体のあるオーバーレイ（作品画像＋Pressable）でタップ受け。
 *     GL 上の透明タップ領域は実機で反応しないことがあるため使わない（794793f で実証）。
 *   ・裏面・spin = ラッパー View の PanResponder（タップ＋全方向回転）。
 *   ・ラッパーの PanResponder は常時装着で、オーバーレイ不在時のタップも拾う保険。
 * 注意: expo-gl / three はネイティブ依存。反映には EAS 再ビルドが必要。
 */

import React, { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  View,
  Image,
  Pressable,
  PanResponder,
  StyleSheet,
  StyleProp,
  ViewStyle,
  type GestureResponderEvent,
} from 'react-native';
import { Canvas, useFrame, useThree } from '@react-three/fiber/native';
import * as THREE from 'three';
import { TextureLoader } from 'expo-three';
import { Asset } from 'expo-asset';
import { createLru } from '../lib/lruCache';
import Animated, {
  withSpring,
  withTiming,
  useSharedValue,
  useAnimatedStyle,
  useAnimatedReaction,
  SharedValue,
} from 'react-native-reanimated';
import {
  renderStoryBackPixels,
  renderAluminumInkPixels,
  BackPixels,
  CardBackData,
  ARTIST_HIT_ZONE,
  artistChevronHitX,
} from '../lib/cardBackTexture';
import { CARD_VERTEX_SHADER, ART_FRAGMENT_SHADER, ALUMINUM_FRAGMENT_SHADER } from '../lib/cardShaders';
import { HOME_ART_FRAGMENT_SHADER, HOME_ALUMINUM_FRAGMENT_SHADER } from '../lib/homeCardShaders';
import { CardSurface } from './CardSurface';
import { CARD_PLACEHOLDER } from './CardFace';
import { PurchaseGlow } from './PurchaseGlow';

/**
 * カードの縦横比（高さ ÷ 幅）。参照は 1.5（2:3）だが、実機で「もう少し縦長に」
 * との判断で気持ち伸ばしている。レイアウト（DiscoverScreen の cardH）と
 * GL メッシュの両方がこの 1 つの値を見るので、ここを変えれば全部が揃う。
 */
export const CARD_ASPECT = 1.56;

// ワールド単位で W×H×D（D=厚み）。
const W = 1.3;
const H = W * CARD_ASPECT;
// 厚み: v99-tsubasa の確定値 P.thk=8.5 / カード幅188.6 ≈ 0.0451
// （v98 の 6.5 から増量。暗色の側面と合わせて「重い板」の見えを作る）
// 参照 _dv3d のメッシュ実寸（1614/1736行: W=1.0 に対し T=0.02835）。
// 旧値 8.5/188.6(=4.5%) は参照の 1.6 倍厚く、回転中にエッジオンへ近づくと
// 側面が分厚いスラブに見えていた（Pixel 6 実機で指摘）。DOM 版の thk=6.5px
// (3.4%) よりもさらに薄いが、3D ビューの見本はメッシュ側なのでそちらへ合わせる。
const DEPTH_RATIO = 0.02835;
// 表・裏の面を側面リングの端から浮かせる量（z ファイティング避け）
const FACE_GAP = 0.002;
// 角丸: --cr = 0.085 × カード幅（v98・全レイヤー共通）
const CORNER_RATIO = 0.085;
const SENS = 0.55; // 1px ドラッグあたりの回転角（度・flip モードのトラックボール用）
const DECAY = 3.0; // 慣性の指数減衰（大きいほど早く止まる・実機調整ポイント）
const STOP_DEG_PER_SEC = 2; // これ未満の角速度で停止
const FRONT_SCALE = 1;
// 裏面（フリップ後＝3D）の表示倍率の上限。参照 v99 `window.__dvScale` = 1.28。
export const CARD_BACK_SCALE_MAX = 1.28;
// 参照の枠内クランプ（_dv3d.layout 1843行）:
//   S = min(1.28, (枠幅*0.86)/カード幅, (枠高*0.82)/カード高)
// 一時期 0.88（縮小）へ変更していたが、参照どおり拡大へ戻す。参照はこの
// クランプで枠からのはみ出しを防いでいるので、クランプごと移植する。
export function computeBackScale(
  frame: { width: number; height: number } | undefined,
  cardW: number,
  cardH: number,
): number {
  if (!frame || frame.width <= 0 || frame.height <= 0) return CARD_BACK_SCALE_MAX;
  return Math.min(
    CARD_BACK_SCALE_MAX,
    (frame.width * 0.86) / cardW,
    (frame.height * 0.82) / cardH,
  );
}
// フリップ後の持ち上げ量。参照は枠高の 3%（Hc*0.03）を上へ（_dv3d.layout 1844行）。
// キャンバスはカード基準なので「カード高に対する比」へ換算して保持する。
// frame 未指定時は参照のデバイス枠 760px / カード高 283px から 0.03*760/283 = 0.0806。
const BACK_LIFT_RATIO_FALLBACK = 0.0806;
function computeBackLiftRatio(
  frame: { width: number; height: number } | undefined,
  cardH: number,
): number {
  if (!frame || frame.height <= 0 || cardH <= 0) return BACK_LIFT_RATIO_FALLBACK;
  return (frame.height * 0.03) / cardH;
}
// 遠近の強さ。参照 v99 は FOV=28°（1831-1834行）。40° では回転中の歪みが強く出る。
const FOV = 28;
// フリップのスラープ係数。参照は 1-exp(-dt*10)（τ=0.1秒・約300msで95%）。
const FLIP_K = 10;
/**
 * 裏返しの重さ（2026-09-24 代表「やってみて考える」）。
 * 以前は FLIP_K の一次遅れで、動き出した瞬間が一番速く、あとは減速するだけ
 * だった（紙を弾いたような軽さ）。タップで裏返す・表へ戻すときだけ、ばねで
 * 動かす: 止まった所から少しためて動き出し、着地で小さく揺れて止まる。
 * 減衰比 0.76 で行き過ぎは約 2.5%（裏返しの 180° に対して 4〜5°）。
 * 指で回している間は従来どおりの一次遅れ（指に遅れず付いてくる）。
 */
const FLIP_SPRING_W = 12;      // 固有角振動数 rad/s
const FLIP_SPRING_Z = 0.76;    // 減衰比
const FLIP_SPRING_STEP = 0.008; // 積分の刻み（秒）。dt が大きくても暴れないように分割
/** 初回だけの「傾けられる」の案内: 傾ける角度（rad）と、傾いたまま待つ時間（秒） */
const PEEK_YAW = 0.45;
const PEEK_HOLD_S = 0.55;
// 落影が消えきる回転角（度）。これ以上傾いたらカードの影は出さない。
const AURA_HIDE_DEG = 10;
// 1フレームで進める時間の上限（秒）。参照 startLoop(): min(max(dt,0),0.05)。
// これが無いと、テクスチャ生成などで JS が数百 ms 止まった直後の 1 フレームで
// 角速度 6rad/s × dt がそのまま積まれ、一気に 100° 以上回る（＝「回転しすぎる」）。
const DT_MAX = 0.05;
// 2D（表面オーバーレイ）復帰時のクロスフェード（ms）。GL 面との差をならす。
// 2D の絵を重ねる時間（保険のタイマーで戻すときだけ使う。通常は傾きで重ねる）
const OVERLAY_FADE_MS = 260;
// 表へ戻るとき、この傾き（度）から 0° にかけて 2D の絵を重ねる。ここより小さい傾きなら
// 平面の絵とカードの形の差（幅 cos8°≒0.99）は見分けられない
const OVERLAY_RAMP_DEG = 8;
// 表面ライティング（uMotion）が効き切る回転角（度）。0°＝素の作品画像、
// これ以上傾いたら参照どおりのライティング。AURA_HIDE_DEG と同値にして、
// 「落影が消える＝カードが動き出した」の境目と揃える。
const MOTION_FULL_DEG = AURA_HIDE_DEG;

// ── ここから下は main 側で入った挙動（この PR でも維持する）──────────
// 裏面トラックボールの傾き上限。1.25rad(≈71.6°) はひっくり返って見えるため
// ±22° に制限する（どの方向にドラッグしても刻印が読める角度で止まる）。
const CARD_ANG_CLAMP = 0.384; // 22° = 22*π/180 ≒ 0.384 rad
// 重力オートリターン: 手を離すと弱いバネで「いま見えている面」の定位置へ戻す。
// 残差は exp(-K*T)。95%戻るまでの時間 T ≒ ln(20)/K なので K=2.0 で約1.5秒
// （main で確定した値をそのまま使う）。
const CARD_RETURN_STIFFNESS = 2.0;
// タップ判定のしきい値（|dx|+|dy| px）。4px では指の微動でドラッグ扱いになり
// タップで戻れないことがあったため 16px まで広げてある。
const TAP_SLOP = 16;
// タップとみなす押してから離すまでの距離（px・参照 up() の tapDist<10）。
// 表面の Pressable も裏面の PanResponder もこれで判定する。
const TAP_DIST = 10;

// ── 購入トランジション「シアンの呼吸」（DESIGN.md PURCHASE） ──
// box-shadow: 0 0 66px 16px rgba(120,232,255,.78)
//             0 0 124px 34px rgba(96,206,224,.5)
//             inset 0 0 0 1px rgba(120,232,255,.5)
// 立ち上がり約0.6秒 → 約700ms で戻す
export const PURCHASE_RISE_MS = 600;
export const PURCHASE_FALL_MS = 700;

// ── flip モードの角度駆動パラメータ（参照 _dv3d 1849-1892行の値そのまま） ──
// 参照値は 0.012 rad/px・慣性 ±6rad/s・減衰 0.94 だが、実機で「アルミの板に
// しては軽すぎる」との判断で全体に感度を落としている。指の移動に対する
// 回り方を鈍くし、慣性も早めに減衰させると「質量のある板を回している」
// 手応えになる。
const FLIP_DRAG_SENS = 0.006; // rad/px（参照 0.012 → 0.008 → さらに減感）
const FLIP_PITCH_MAX = 0.22;  // ピッチ上限（±12.6°。参照 v101 の ±22° から縮小）
const FLIP_VEL_MAX = 3;       // ヨーのフリック角速度上限（rad/s）
const FLIP_VEL_DECAY = 0.92;  // 慣性減衰（参照 0.94 より早く止まる＝重い）
// ── ピッチ（縦なぞり）だけ弱める。参照 v101 ──
// 旧値は ±1.25 rad（±71.6°）まで倒れてカードがエッジオンになり、絵柄も
// 裏面テキストも読めない姿勢で止まっていた。上限・感度・慣性を抑え、指を
// 離したらゆっくり正面へ戻す。ヨー（横スピン＝裏返し）は従来どおり無制限。
// 裏面は文字を読ませる面なので、縦の傾きはヨーよりさらに不利にする。
// 斜めに払ったときに「足を向けた」ように傾いて文字が正面を向かなくなるのを
// 防ぐため、感度・上限・慣性を下げ、復帰を速める。
const FLIP_PITCH_SENS = 0.0018;  // rad/px（ヨーの 0.006 に対し約 1/3）
const FLIP_PITCH_VEL_MAX = 0.6;  // ピッチのフリック角速度上限（rad/s）
const FLIP_PITCH_RECENTER = 3.5; // 正面への復帰レート（exp(-dt*3.5)・参照 2.0 より速い）
// 縦ドラッグ → ピッチの符号。ヨー fy で裏面が手前（cos<0）なら -1、表面が手前なら +1。
// どちらの面でも「上スワイプ→上端が奥 / 下スワイプ→上端が手前」に揃える
const pitchSign = (fy: number): number => (Math.cos(fy) < 0 ? -1 : 1);
// 閉じアニメの強制終了（参照 close(): now-closeT0>1500）
const CLOSE_TIMEOUT_S = 1.5;
// フリック速度のサンプル窓(ms)。参照 move(): while(tn-samples[0].t>120) shift()
// PanResponder の g.vx/g.vy は直近1イベントの瞬時値でばらつくため使わない
const VEL_WINDOW_MS = 120;
// ── トラックボール回転の状態（JS スレッドで共有する ref） ──
export type SpinState = {
  q: THREE.Quaternion;   // 現在の姿勢
  vx: number;            // X軸まわり角速度（度/秒・縦なぞり由来）
  vy: number;            // Y軸まわり角速度（度/秒・横なぞり由来）
  dragging: boolean;
  target: THREE.Quaternion | null; // フリップ等のスラープ目標（null=なし）
  animating: boolean;    // フリップ演出中（この間ドラッグ無効）
  scale: number;         // 現在の表示倍率（フリップ完了時に確定する値）
  startScale: number;    // フリップ開始時点の倍率（スラープ元）
  finalScale: number;    // フリップ完了後に確定させる倍率（表=1 / 裏=1.28）
  lift: number;          // 現在の持ち上げ量（world 単位・上が正）
  startLift: number;     // フリップ開始時点の持ち上げ量
  finalLift: number;     // フリップ完了後に確定させる持ち上げ量（表=0 / 裏=上へ）

  // ── flip モード専用（参照 _dv3d と同じヨー/ピッチの2角度駆動） ──
  // クォータニオンの slerp は正面→真後ろ(180°)の回転軸が不定で、開くたびに
  // 違う回り込み方をして不安定に見える。参照は angY/angX の2角度を明示的に
  // 動かすので毎回同じ回り方になる。flip モードでは q をこの2角度から合成する。
  fy: number;       // ヨー angY（ラジアン・0=表 / π=裏）
  fx: number;       // ピッチ angX（ラジアン・±0.38 clamp）
  tfy: number;      // ヨー目標
  tfx: number;      // ピッチ目標
  fvy: number;      // ヨー角速度（rad/s・フリック慣性）
  fvx: number;      // ピッチ角速度
  qq: number;       // 開閉進捗 q（0=表 / 1=裏。拡大・持ち上げの補間に使う）
  tqq: number;      // 進捗目標

  // ── 参照 _dv3d の mode（1849-1894行）──
  // bool 1つでは「閉じアニメ中」を表現できず、その間のタップが再オープンに
  // 化けていた。参照は tapDist<10 && mode==='open' でしか反応しないので、
  // closing 中のタップは完全に無視される。3状態にして同じ挙動へ揃える。
  mode: FlipMode;
  /** closing に入ってからの経過秒。参照 close() の 1500ms 強制終了用 */
  closeElapsed: number;
  /** 裏返しのばね（タップで裏返す・表へ戻す間だけ true） */
  flipAnim: boolean;
  /** ばねの速度（ヨー rad/s・開閉進捗 /s） */
  fyV: number;
  qqV: number;
  /** 初回の案内で傾いたまま待つ残り秒（0 なら案内中ではない） */
  peekT: number;
  /** 表へ戻る途中で、もう 2D の絵を出し始めたか（着地を待たずに重ね始める。2026-10-15） */
  preLanded: boolean;
};

/** 'idle'=表で静止 / 'open'=裏（回転可） / 'closing'=表へ戻り中（入力を受けない） */
export type FlipMode = 'idle' | 'open' | 'closing';

/**
 * 高分解能の現在時刻(ms)。Date.now() は分解能 1ms しかなく、120ms 窓の両端が
 * 同じミリ秒に入ると dt=0.001 に落ちて速度が 1000 倍に見え、clamp 上限へ
 * 張り付く（＝軽く弾いただけで回りすぎる）。参照は performance.now()。
 */
const nowMs = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();

const TMP_Q = new THREE.Quaternion();
const TMP_AXIS = new THREE.Vector3();
const TMP_FRONT = new THREE.Vector3();
// 参照の回転行列 mRotY(angY)·mRotX(angX) と同じ合成順（Y が外側 = 'YXZ'）
const TMP_EULER = new THREE.Euler(0, 0, 0, 'YXZ');

// 表面（正面）と裏面（Y軸まわり180°）の姿勢
const Q_FRONT = new THREE.Quaternion();
const Q_BACK = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

/** 世界座標系で (degX, degY) ぶん回転を加える（軸 = 指の移動と直交） */
function applySpin(q: THREE.Quaternion, degX: number, degY: number) {
  const mag = Math.hypot(degX, degY);
  if (mag < 1e-4) return;
  TMP_AXIS.set(degX / mag, degY / mag, 0);
  TMP_Q.setFromAxisAngle(TMP_AXIS, (mag * Math.PI) / 180);
  q.premultiply(TMP_Q);
}

const TMP_Q2 = new THREE.Quaternion();

/**
 * flip モード裏面のトラックボール回転を、Q_BACK（真裏向き）から
 * CARD_ANG_CLAMP（±22°）以上は傾かないように抑える。
 * どの方向にドラッグしても、絵柄・刻印テキストが読める角度で止まる
 * （spin モードの縦クランプと同じ 22° を、こちらは全方向に適用する）。
 */
function clampTiltFromBack(q: THREE.Quaternion) {
  const dot = Math.max(-1, Math.min(1, Math.abs(q.dot(Q_BACK))));
  const angle = 2 * Math.acos(dot);
  if (angle > CARD_ANG_CLAMP) {
    TMP_Q2.copy(q);
    q.copy(Q_BACK).slerp(TMP_Q2, CARD_ANG_CLAMP / angle);
  }
}

// Q_BACK からの傾き角（rad）。clampTiltFromBack と同じ式。
function angleToQBack(q: THREE.Quaternion): number {
  const dot = Math.max(-1, Math.min(1, Math.abs(q.dot(Q_BACK))));
  return 2 * Math.acos(dot);
}
// 作家名エリアのヒットテストを信頼してよい傾きの上限（rad）。
// CARD_ANG_CLAMP（±22°）より狭くして、平面近似の誤差が大きくなる浅い角度では
// 作家名タップを諦めて通常のフリップへ倒す（実機調整ポイント）。
const ARTIST_HIT_TILT_MAX = 0.15; // ≈8.6°

/**
 * タップ位置（ラッパー左上基準・px）が、裏面カードの作家名エリア
 * （ARTIST_HIT_ZONE）に当たっているかの近似判定。
 * カードは中心 (width/2, height/2 - liftPx) を基準に backScale 倍で
 * 描かれるという前提（カードが Q_BACK 付近＝ほぼ平面向きのときだけ成立する
 * 近似。3D の投影を厳密に解いているわけではない）。
 */
function isArtistNameHit(
  localX: number,
  localY: number,
  width: number,
  height: number,
  backScale: number,
  liftPx: number,
  artist?: string,
): boolean {
  if (width <= 0 || height <= 0) return false;
  const centerX = width / 2;
  const centerY = height / 2 - liftPx;
  // 作家名のところは反応させず、直後の "›" だけを当たりにする（2026-10-25 指示）
  const chev = artistChevronHitX(artist);
  const chevX = centerX + (chev.xCenter - 0.5) * width * backScale;
  const halfW = width * backScale * chev.halfWidth;
  const top = centerY + (ARTIST_HIT_ZONE.yTop - 0.5) * height * backScale;
  const bottom = centerY + (ARTIST_HIT_ZONE.yBottom - 0.5) * height * backScale;
  return localX >= chevX - halfW && localX <= chevX + halfW && localY >= top && localY <= bottom;
}

// 決定論ハッシュ（0..1）
function hash(x: number): number {
  const s = Math.sin(x * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * 側面（edgeLayer）の縦グラデーション（v99-tsubasa・参照 37-39行）:
 *   #7C889E 0% → #4A5266 34% → #2C3244 62% → #1B2030 100%
 *   + inset 0  1px 0 rgba(255,255,255,.55)  ← 上辺の白ヘアライン反射
 *   + inset 0 -1px 0 rgba(0,0,0,.35)        ← 下辺の陰り
 *
 * v98 の明色スチール（#D8E2F1→#9AA8BE）から暗色へ反転させている。
 * 明るい側面は「光る板」に見えてしまい、暗くすると「透けない重い素材＝
 * 削り出し金属」になる。角から明色が覗く問題もこれで消える。
 *
 * 1×N の DataTexture（行0 = v0 = カード下端）。上下 1px 相当のヘアラインを
 * 焼き込むため N=256（カード高 283px ≒ 1.1px/texel）。
 */
function makeEdgeGradientTexture(homeFinish = false): THREE.DataTexture {
  const N = 256;
  // [位置, RGB] — CSS 180deg（0=上端 → 1=下端）
  const stops: [number, number[]][] = homeFinish ? [
    [0.0, [0xef, 0xf4, 0xfa]], [0.34, [0x9a, 0xaa, 0xbb]],
    [0.62, [0x44, 0x51, 0x63]], [1.0, [0xc1, 0xce, 0xdb]],
  ] : [
    [0.0, [0x7c, 0x88, 0x9e]],
    [0.34, [0x4a, 0x52, 0x66]],
    [0.62, [0x2c, 0x32, 0x44]],
    [1.0, [0x1b, 0x20, 0x30]],
  ];
  const data = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    const v = i / (N - 1); // 0=下端(v0) → 1=上端
    const t = 1 - v;       // CSS 180deg（上→下）に合わせる
    let c = stops[stops.length - 1][1];
    for (let k = 0; k < stops.length - 1; k++) {
      const [p0, c0] = stops[k];
      const [p1, c1] = stops[k + 1];
      if (t <= p1) {
        const m = (t - p0) / (p1 - p0);
        c = c0.map((a, j) => a + (c1[j] - a) * m);
        break;
      }
    }
    // 上辺 1px の白ヘアライン反射 / 下辺 1px の陰り（inset box-shadow 相当）
    if (i === N - 1) c = c.map((a) => a + (255 - a) * 0.55);
    else if (i === 0) c = c.map((a) => a * (1 - 0.35));

    data[i * 4] = c[0];
    data[i * 4 + 1] = c[1];
    data[i * 4 + 2] = c[2];
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, 1, N, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

/** 縦ヘアラインのブラッシュドアルミ質感（DataTexture・列ごとに輝度を変える） */
function makeBrushedTexture(): THREE.DataTexture {
  const w = 96;
  const h = 8;
  const data = new Uint8Array(w * h * 4);
  for (let x = 0; x < w; x++) {
    const col = 150 + Math.floor(hash(x * 1.7) * 80); // 列の基本輝度
    for (let y = 0; y < h; y++) {
      const n = Math.max(60, Math.min(235, col + Math.floor((hash(x * 7.1 + y) - 0.5) * 26)));
      const i = (y * w + x) * 4;
      data[i] = n;          // R
      data[i + 1] = n + 2;  // G（わずかに寒色）
      data[i + 2] = n + 8;  // B
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

// 角丸長方形の THREE.Shape（中心原点）
function roundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + h - r);
  s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
  s.lineTo(x + r, y + h);
  s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + r);
  s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

// ShapeGeometry の UV を 0..1 に正規化（頂点座標→カード全面マッピング）
function remapUV(geo: THREE.BufferGeometry, w: number, h: number) {
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, pos.getX(i) / w + 0.5, pos.getY(i) / h + 0.5);
  }
  uv.needsUpdate = true;
}

// ── 裏面刻印テクスチャのキャッシュ ────────────────────────────────
// 曲を送るたびに renderAluminumInkPixels が Skia.Surface.Make(1024,1536) を
// 起こし、数十回の drawText を流し、readPixels で 6.3MB を吸い出し、さらに
// 行反転コピーで 6.3MB を作る。一時確保は 1 回あたり約 19MB で、これが JS
// スレッド同期で走るため、連続スワイプでは GC 圧と CPU 発熱に直結していた。
// 作品は増えないので、隣接3曲ぶん持っておけば往復スワイプで焼き直しが消える。
//
// limit は prev / active / next の 3。追い出されるのは必ず「いま表示していない
// 最も古いもの」なので、表示中のテクスチャを dispose してしまう事故は起きない。
const inkTexCache = createLru<THREE.DataTexture>({
  limit: 3,
  onEvict: (t) => t.dispose(),
});
// ホームで札が止まってから刻印を焼くまでの待ち(ms)。連続で送っている間は焼かない
const BACK_INK_IDLE_MS = 400;

// Skia の RGBA ピクセル → three の DataTexture（行順を反転）
function pixelsToTexture(res: BackPixels): THREE.DataTexture {
  const { pixels, width: tw, height: th } = res;
  const flipped = new Uint8Array(pixels.length);
  const row = tw * 4;
  for (let y = 0; y < th; y++) {
    flipped.set(pixels.subarray((th - 1 - y) * row, (th - y) * row), y * row);
  }
  const t = new THREE.DataTexture(flipped, tw, th, THREE.RGBAFormat);
  t.needsUpdate = true;
  return t;
}

const CardMesh: React.FC<{
  homeFinish: boolean;
  spin: React.MutableRefObject<SpinState>;
  /** 親（ジェスチャ側）が GL の再描画ループを起こすための invalidate 窓口 */
  kick: React.MutableRefObject<() => void>;
  frontUri: string;
  backData?: CardBackData;
  backStyle: 'aluminum' | 'story';
  depthRatio: number;
  rotationEnabled: boolean;
  /** カードの見かけ寸法(px)。表面オーバーレイを px 基準で描くため */
  cardPx: { width: number; height: number };
  /** true = flip モード（参照 _dv3d の角度駆動）/ false = spin モード（トラックボール） */
  flipDrive?: boolean;
  /** flip モードで、いま裏面を見せようとしているか（裏返した／裏返している） */
  backWanted?: boolean;
  /** 裏面の表示倍率（参照 S）。枠内クランプ済みの値を親が計算して渡す */
  backScale: number;
  /** 裏面の持ち上げ量（カード高比。参照 枠高の3%） */
  backLiftRatio: number;
  /** 表面からの回転角（度）。落影もこの値から UI スレッド側で導出する */
  rotationOut: SharedValue<number>;
  flipProgressOut?: SharedValue<number>;
  onFrontLoaded?: () => void;
  /** flip モードで「表へ戻り切った」瞬間（closing のスナップ成立時）に一度だけ呼ぶ */
  onClosed?: () => void;
}> = ({ homeFinish, spin, kick, frontUri, backData, backStyle, depthRatio, rotationEnabled, cardPx, flipDrive, backWanted, backScale, backLiftRatio, rotationOut, flipProgressOut, onFrontLoaded, onClosed }) => {
  const groupRef = useRef<THREE.Group>(null);
  // frameloop="demand" の再描画要求。ジェスチャ開始（親）とテクスチャ到着で起こし、
  // 動いている間は useFrame 自身が次のフレームを要求し続ける（自走）。
  const invalidate = useThree((st) => st.invalidate);
  kick.current = invalidate;
  // useFrame の中から最新のコールバックを呼ぶ（依存で useFrame を張り直さない）
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  const [frontTex, setFrontTex] = useState<THREE.Texture | null>(null);
  const [backTex, setBackTex] = useState<THREE.DataTexture | null>(null); // backStyle='story' 用
  const [inkTex, setInkTex] = useState<THREE.DataTexture | null>(null);  // backStyle='aluminum' の刻印
  const brushed = useMemo(makeBrushedTexture, []); // 'story' のテクスチャ読込待ちフォールバック
  // Materials do not dispose their textures. Release scene-owned textures after
  // replacement/unmount; the shared ink texture remains owned by inkTexCache.
  useEffect(() => () => { frontTex?.dispose(); }, [frontTex]);
  useEffect(() => () => { backTex?.dispose(); }, [backTex]);
  useEffect(() => () => { brushed.dispose(); }, [brushed]);

  // テクスチャ更新をコミット後に 1 フレーム描いて反映する。
  // 依存配列なしだと毎レンダー発火し、再レンダーのたびに GL を起こしていた。
  useEffect(() => {
    invalidate();
  }, [invalidate, frontTex, backTex, inkTex, backScale, backLiftRatio]);

  // ── シェーダーマテリアル（Web版リファレンス移植・lib/cardShaders.ts） ──
  // 表面: ライティング＋傾きで動く光の帯（優先項目①）。spin/flip 両モード共通。
  const uLightVec = useMemo(() => new THREE.Vector3(0.45, -0.55, -0.8), []);
  const frontMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: CARD_VERTEX_SHADER,
        fragmentShader: homeFinish ? HOME_ART_FRAGMENT_SHADER : ART_FRAGMENT_SHADER,
        uniforms: {
          map: { value: null },
          uHasMap: { value: 0 },
          uLight: { value: uLightVec },
          // 0=正面で静止 / 1=傾いている。useFrame が回転角から毎フレーム更新する。
          // spin（プレイヤー）は常時ライティングなので 1 のまま使う。
          uMotion: { value: 1 },
          // 表面オーバーレイ（金の内枠・下端シャドウ）を px 基準で描くための実寸
          uCardPx: { value: new THREE.Vector2(cardPx.width, cardPx.height) },
          // 作品画像の切り出し（cover）。テクスチャが載ってから実寸で決める
          uArtUv: { value: new THREE.Vector2(1, 1) },
        },
      }),
    [homeFinish, uLightVec, cardPx.width, cardPx.height],
  );
  useEffect(() => {
    frontMaterial.uniforms.map.value = frontTex;
    frontMaterial.uniforms.uHasMap.value = frontTex ? 1 : 0;
    frontMaterial.uniforms.uCardPx.value.set(cardPx.width, cardPx.height);
    // 作品とカードの縦横比が違うぶんを、中央で切って合わせる（cover）。
    // 静止時に見えているのは RN Image（resizeMode="cover"）なので、GL 面も
    // 同じ切り出しにしないと、裏返し始めた瞬間に作品の framing が変わる。
    const img = frontTex?.image as { width?: number; height?: number } | undefined;
    const iw = img?.width ?? 0;
    const ih = img?.height ?? 0;
    const aCard = cardPx.height / Math.max(1, cardPx.width);
    const aArt = iw > 0 && ih > 0 ? ih / iw : aCard;
    frontMaterial.uniforms.uArtUv.value.set(
      aArt < aCard ? aArt / aCard : 1,
      aArt < aCard ? 1 : aCard / aArt,
    );
    frontMaterial.uniformsNeedUpdate = true;
  }, [frontTex, frontMaterial, cardPx.width, cardPx.height]);

  // 裏面（aluminum）: procedural金属＋ヘアライン＋スカイ反射（優先項目②）
  //   ＋刻印テクスチャのアルファ合成（優先項目③）。'story' は従来どおり
  //   flatテクスチャ（meshBasicMaterial）のまま（利用箇所なし・後方互換で維持）。
  const aluminumMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: CARD_VERTEX_SHADER,
        fragmentShader: homeFinish ? HOME_ALUMINUM_FRAGMENT_SHADER : ALUMINUM_FRAGMENT_SHADER,
        uniforms: { inkMap: { value: null }, uHasInk: { value: 0 }, uLight: { value: uLightVec } },
      }),
    [homeFinish, uLightVec],
  );
  useEffect(() => {
    aluminumMaterial.uniforms.inkMap.value = inkTex;
    aluminumMaterial.uniforms.uHasInk.value = inkTex ? 1 : 0;
    aluminumMaterial.uniformsNeedUpdate = true;
  }, [inkTex, aluminumMaterial]);

  useEffect(
    () => () => {
      frontMaterial.dispose();
      aluminumMaterial.dispose();
    },
    [frontMaterial, aluminumMaterial],
  );

  const T = W * depthRatio;

  // 角丸カードのジオメトリ（表・裏の面＋側面リング）
  const geos = useMemo(() => {
    const shape = roundedRectShape(W, H, CORNER_RATIO * W);
    const front = new THREE.ShapeGeometry(shape, 12);
    remapUV(front, W, H);
    const back = front.clone();
    back.rotateY(Math.PI); // 裏向き（フリップ後に正しく読める向き）
    const side = new THREE.ExtrudeGeometry(shape, {
      depth: T,
      bevelEnabled: false,
      curveSegments: 12,
    });
    side.translate(0, 0, -T / 2);
    // 側面の UV をカード高さ方向へ貼り直し（edgeLayer の縦グラデ用）
    {
      const pos = side.getAttribute('position');
      const uv = side.getAttribute('uv');
      for (let i = 0; i < pos.count; i++) {
        uv.setXY(i, 0.5, pos.getY(i) / H + 0.5);
      }
      uv.needsUpdate = true;
    }
    return { front, back, side };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [T]);

  // 側面: edgeLayer の縦グラデーション（#D8E2F1→55% #BCC9DC→#9AA8BE・非ライティング=CSSと同じ）
  const sideMats = useMemo(() => {
    const m = new THREE.MeshBasicMaterial({ map: makeEdgeGradientTexture(homeFinish) });
    return [m, m]; // [キャップ, 側面] — キャップは面プレートの背後で見えない
  }, [homeFinish]);
  useEffect(() => () => { sideMats[0].map?.dispose(); sideMats[0].dispose(); }, [sideMats]);

  // 裏面テクスチャ:
  //   aluminum = 刻印のみ（透明背景・金属地はシェーダー側）を同期生成
  //   story    = 従来どおりフロストのストーリー面テクスチャを非同期生成
  useEffect(() => {
    if (!backData) return;
    if (backStyle === 'aluminum') {
      // 1024x1536 の刻印を**同期で**焼くので、札が入れ替わったフレームにそのまま
      // 乗せると JS が数十 ms 止まり、表面の絵の差し替えがそのぶん遅れる
      // （＝前の札が中央に残る時間が伸びる）。裏面は裏返すまで見えないので、
      // 次のフレームへ逃がす（2026-09-12）。
      //
      // ホーム（flip モード）では、札が落ち着くまで焼かない（2026-09-22）。連続で
      // 曲を送ると、通り過ぎるだけの札ごとに約 19MB の一時確保と数十 ms の同期処理が
      // 走り、JS の遅れと発熱の元になっていた。裏返したとき（backWanted）はすぐ焼く。
      const bake = () => {
        try {
          // 内容でキーを引く。backData は DiscoverScreen 側で useMemo 済みだが、
          // 参照ではなく中身でキーにしておくと、別経路（再生画面・作品詳細）から
          // 同じ作品を開いたときにも当たる。
          const key = `alum|${JSON.stringify(backData)}`;
          let tex = inkTexCache.get(key);
          if (!tex) {
            const res = renderAluminumInkPixels(backData);
            if (res) {
              tex = pixelsToTexture(res);
              inkTexCache.set(key, tex);
            }
          }
          // ここで prev?.dispose() をしてはいけない。テクスチャの所有者は
          // キャッシュに移っており、差し替えのたびに解放すると、キャッシュに
          // 載ったままの生きたテクスチャを壊してしまう。症状は「1曲戻ったときだけ
          // 裏面が真っ黒」という再現条件つきの形で出る。解放は追い出し時だけ。
          if (tex) setInkTex(tex);
        } catch {}
      };
      if (!flipDrive || backWanted) {
        const raf = requestAnimationFrame(bake);
        return () => cancelAnimationFrame(raf);
      }
      const idle = setTimeout(bake, BACK_INK_IDLE_MS);
      return () => clearTimeout(idle);
    }
    let alive = true;
    (async () => {
      try {
        // 裏面の刻印テクスチャ。参照 __dvMakeInk は 2048x4096 だが、実機では
        // 開いたカードの実表示が最大 ~364pt(=DPR3 で ~1092px) なので 1024x1536
        // で 4 倍以上の余裕がある。2048x4096 は RGBA で 32MB 使うため採らない。
        const res = await renderStoryBackPixels(backData, frontUri, 1024, 1536);
        if (res && alive) setBackTex(pixelsToTexture(res));
      } catch {}
    })();
    return () => { alive = false; };
  }, [backData, backStyle, frontUri, flipDrive, backWanted]);

  // 作品画像テクスチャの読み込み（remote → ローカルへ落としてから）
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const asset = Asset.fromURI(frontUri);
        await asset.downloadAsync();
        const uri = asset.localUri ?? asset.uri;
        const tex = await new TextureLoader().loadAsync(uri);
        tex.colorSpace = THREE.SRGBColorSpace;
        if (alive) {
          setFrontTex(tex);
          onFrontLoaded?.();
        } else tex.dispose();
      } catch {
        // 読み込み失敗時はプレースホルダ色のまま
      }
    })();
    return () => { alive = false; };
  }, [frontUri]);

  // 毎フレーム: フリップ演出 → 慣性 → 姿勢を mesh へ → 表面の向きを外部へ通知
  useFrame((_, dtRaw) => {
    // 参照と同じく 50ms で頭打ちにする（フレーム落ち後の角度暴走を防ぐ）
    const dt = Math.min(dtRaw, DT_MAX);
    const s = spin.current;
    if (flipDrive) {
      // ── flip モード: 参照 _dv3d の startLoop()（1889-1897行）を移植 ──
      // ドラッグ中でなければフリック慣性を目標角へ積み、指数減衰させる
      if (!s.dragging) {
        s.tfy += s.fvy * dt;
        s.tfx = Math.max(-FLIP_PITCH_MAX, Math.min(FLIP_PITCH_MAX, s.tfx + s.fvx * dt));
        const df = Math.pow(FLIP_VEL_DECAY, dt * 60);
        s.fvx *= df;
        s.fvy *= df;
        // 指を離したらピッチだけ正面へ戻す（参照 v101）。倒れたまま止まらない
        s.tfx *= Math.exp(-dt * FLIP_PITCH_RECENTER);
      }
      // 初回の案内: 傾いたまま少し待ってから、表の真正面へ戻す
      if (s.mode === 'closing' && s.peekT > 0) {
        s.peekT -= dt;
        if (s.peekT <= 0) {
          s.peekT = 0;
          s.tfy = Math.round(s.fy / (2 * Math.PI)) * 2 * Math.PI;
          s.flipAnim = true;
          s.closeElapsed = 0;
          s.preLanded = false;
        }
      }
      // 参照と同じ平滑化 sm = 1 - exp(-dt·10)
      const sm = 1 - Math.exp(-dt * FLIP_K);
      if (s.flipAnim && !s.dragging) {
        // 裏返し・表へ戻す間はばね（重さ）。刻みを細かくして安定させる
        const w2 = FLIP_SPRING_W * FLIP_SPRING_W;
        const c = 2 * FLIP_SPRING_Z * FLIP_SPRING_W;
        const n = Math.max(1, Math.ceil(dt / FLIP_SPRING_STEP));
        const h = dt / n;
        for (let i = 0; i < n; i++) {
          s.fyV += (w2 * (s.tfy - s.fy) - c * s.fyV) * h;
          s.fy += s.fyV * h;
          s.qqV += (w2 * (s.tqq - s.qq) - c * s.qqV) * h;
          s.qq += s.qqV * h;
          // 大きさ・持ち上げ（開閉進捗）は行き過ぎさせない。揺れは回転だけ。
          // 行き過ぎると、表へ戻る着地でカードが一瞬本来より小さくなり、そのあと
          // 平面の絵へ切り替わって「一回り大きくなった」ように見えた（2026-09-25 実機）
          if (s.qq < 0) {
            s.qq = 0;
            if (s.qqV < 0) s.qqV = 0;
          } else if (s.qq > 1) {
            s.qq = 1;
            if (s.qqV > 0) s.qqV = 0;
          }
        }
        if (
          Math.abs(s.tfy - s.fy) < 0.01 &&
          Math.abs(s.fyV) < 0.15 &&
          Math.abs(s.tqq - s.qq) < 0.01 &&
          Math.abs(s.qqV) < 0.15
        ) {
          s.fy = s.tfy;
          s.qq = s.tqq;
          s.fyV = 0;
          s.qqV = 0;
          s.flipAnim = false;
        }
      } else {
        s.fy += (s.tfy - s.fy) * sm;
        s.qq += (s.tqq - s.qq) * sm;
        s.fyV = 0;
        s.qqV = 0;
      }
      s.fx += (s.tfx - s.fx) * sm;
      // 表へ戻り切ったらスナップ（参照: |ΔangY|<0.06 && |angX|<0.06 && q<0.04
      //   || now-closeT0>1500）。後者の保険が無いと、着地条件を満たせない姿勢で
      //   止まったときに closing のまま入力を受け付けなくなる。
      if (s.mode === 'closing') {
        s.closeElapsed += dt;
        // ばねが揺れ終わるまで着地にしない（途中で止めると揺れが途切れて跳ねる）
        const landed =
          !s.flipAnim &&
          s.peekT <= 0 &&
          Math.abs(s.fy - s.tfy) < 0.06 &&
          Math.abs(s.fx) < 0.06 &&
          s.qq < 0.04;
        if (landed || s.closeElapsed > CLOSE_TIMEOUT_S) {
        s.fy = s.tfy;
        s.fx = 0;
        s.qq = 0;
        s.mode = 'idle';
        // 2D（表面オーバーレイ）への復帰は「見た目が正面に戻り切った瞬間」に行う。
        // 固定 550ms タイマーだと復帰がアニメの途中／終了後に飛び込んで
        // カードが一段跳ねて見えるため、実際の着地でのみ通知する。
        onClosedRef.current?.();
        }
      }
      // 姿勢 = RotY(angY)·RotX(angX)。拡大・持ち上げは進捗 q で補間（参照 1895-1897行）
      TMP_EULER.set(s.fx, s.fy, 0, 'YXZ');
      s.q.setFromEuler(TMP_EULER);
      const scaleVal = 1 + (backScale - 1) * s.qq;
      const liftVal = H * backLiftRatio * s.qq;
      if (groupRef.current) {
        groupRef.current.scale.setScalar(scaleVal);
        groupRef.current.position.y = liftVal;
      }
      s.scale = scaleVal;
      s.lift = liftVal;
      // 接地影など外側のレイヤーが同じ縮小へ追従できるよう進捗を流す
      if (flipProgressOut) flipProgressOut.value = s.qq;
    } else if (s.animating && s.target) {
      // 目標姿勢へスラープ（フリップの回り込み演出）。近づいたら確定。
      const k = Math.min(1, dt * FLIP_K);
      s.q.slerp(s.target, k);
      s.vx = 0;
      s.vy = 0;
      // 回転・倍率・持ち上げを同じ進捗で補間して同時に着地させる（参照 _dv3d は
      // rot / scale / offset を共通の平滑化係数 sm で動かし、途中の跳ねは無い）。
      // （表→裏: 1 → BACK_SCALE / 裏→表: BACK_SCALE → 1）
      const ang = s.q.angleTo(s.target); // π→0 と減っていく
      const progress = 1 - Math.min(1, ang / Math.PI);
      const scaleVal = s.startScale + (s.finalScale - s.startScale) * progress;
      const liftVal = s.startLift + (s.finalLift - s.startLift) * progress;
      if (groupRef.current) {
        groupRef.current.scale.setScalar(scaleVal);
        groupRef.current.position.y = liftVal;
      }
      s.scale = scaleVal;
      s.lift = liftVal;
      if (ang < 0.02) {
        s.q.copy(s.target);
        s.animating = false;
        s.target = null;
        if (groupRef.current) {
          groupRef.current.scale.setScalar(s.finalScale);
          groupRef.current.position.y = s.finalLift;
        }
        s.scale = s.finalScale;
        s.lift = s.finalLift;
      }
    } else if (!s.dragging && rotationEnabled) {
      const speed = Math.hypot(s.vx, s.vy);
      if (speed > STOP_DEG_PER_SEC) {
        applySpin(s.q, s.vx * dt, s.vy * dt);
        clampTiltFromBack(s.q);
        const f = Math.exp(-DECAY * dt);
        s.vx *= f;
        s.vy *= f;
      } else {
        s.vx = 0;
        s.vy = 0;
      }
      // 重力オートリターン（コレクション/プレイヤーの spin モードと同じ仕様・
      // 同じ時定数）: 指を離すと弱いバネで静止姿勢へ戻す。
      // この分岐は isFlip かつ rotationEnabled（=flipped）のときだけ通るので、
      // 自由回転できるのは常に「裏面から」——表面はタップ以外で動かないため
      // ここには来ない。ただし裏面のまま自由回転している間に表向きまで
      // 回した場合、常に Q_BACK 固定で戻すと表を向いた直後にまた裏へ
      // 引き戻ってしまう（spin モードには無い挙動）。spin モードと同じく
      // 「いま見えている面」で戻り先を決め、表向きなら Q_FRONT・裏向きなら
      // Q_BACK に収束させる（表面法線の world Z 成分の符号で判定）。
      // 慣性が乗っているあいだは speed 側が優勢、慣性が減衰するとこの項が
      // 効いて最終的にどちらかの定位置へ収束する（残差 exp(-K*T)・95%収束 ≒3秒）。
      TMP_FRONT.set(0, 0, 1).applyQuaternion(s.q);
      const target = TMP_FRONT.z >= 0 ? Q_FRONT : Q_BACK;
      const kRet = 1 - Math.exp(-dt * CARD_RETURN_STIFFNESS);
      s.q.slerp(target, kRet);
    }
    if (groupRef.current) groupRef.current.quaternion.copy(s.q);
    // 表面法線と視線のなす角。cos = 表向き度（参照の fore）
    TMP_FRONT.set(0, 0, 1).applyQuaternion(s.q);
    const z = Math.max(-1, Math.min(1, TMP_FRONT.z));
    // JS スレッドから SharedValue へ書くと、1本ごとにクロージャを
    // createSerializable して UI スレッドへスケジュールする。毎フレームの
    // コストなので本数を絞る。落影も接地影も、この回転角ひとつから
    // UI スレッド側の derived で出せる。
    const tiltDeg = (Math.acos(z) * 180) / Math.PI;
    rotationOut.value = tiltDeg;
    // 表へ戻る途中、ほぼ正面（傾き 2.5° 未満・持ち上げもほぼ戻った）に来たら、ばねが
    // 止まり切るのを待たずに 2D の絵を重ね始める。以前は完全に止まるまで（約 0.5 秒）
    // GL の絵のままで、その間に表面のライティングが抜けて絵が少しずつ暗くなり、
    // そこへ明るい 2D の絵が急に乗るので「戻った直後にちらつく」と見えた（2026-10-15 実機収録）
    if (
      flipDrive &&
      s.mode === 'closing' &&
      !s.preLanded &&
      s.peekT <= 0 &&
      s.closeElapsed > 0.15 &&
      tiltDeg < 2.5 &&
      s.qq < 0.06
    ) {
      s.preLanded = true;
      onClosedRef.current?.();
    }
    // 表面ライティングの効き。flip（ホーム）は静止時に RN <Image> と一致させたい
    // ので 0 まで落とす。spin（プレイヤー）は平面オーバーレイを持たないため常時 1。
    frontMaterial.uniforms.uMotion.value = flipDrive
      ? Math.min(1, tiltDeg / MOTION_FULL_DEG)
      : 1;
    // ── frameloop="demand" の自走判定 ──
    // 動きが残っている間だけ次フレームを要求する。静止したら要求が止まり、
    // GL は 1 フレームも描かない（Pixel 6 で「常時 60fps で GL が回り続けて
    // 重い」の対策。C/D ブロックの「止まっている時計は回さない」と同じ規律）。
    const moving =
      s.dragging ||
      s.animating ||
      s.flipAnim ||
      s.mode === 'closing' ||
      Math.abs(s.tfy - s.fy) > 1e-4 ||
      Math.abs(s.tfx - s.fx) > 1e-4 ||
      Math.abs(s.tqq - s.qq) > 1e-4 ||
      Math.abs(s.fvx) + Math.abs(s.fvy) > 1e-3 ||
      Math.abs(s.vx) + Math.abs(s.vy) > 0;
    if (moving) invalidate();
  });

  return (
    <group ref={groupRef}>
      {/* 側面リング（角丸の厚み・明色スチール） */}
      <mesh geometry={geos.side} material={sideMats} />
      {/* 表: アート面（ライティング＋傾きで動く光の帯・優先項目①） */}
      <mesh geometry={geos.front} position={[0, 0, T / 2 + FACE_GAP]} material={frontMaterial} />
      {/* 裏: aluminum=procedural金属＋ヘアライン＋スカイ反射＋刻印合成（優先項目②③）
             story  =従来のフラットテクスチャ（現状呼び出し元なし・後方互換で維持） */}
      {backStyle === 'aluminum' ? (
        <mesh geometry={geos.back} position={[0, 0, -T / 2 - FACE_GAP]} material={aluminumMaterial} />
      ) : (
        <mesh geometry={geos.back} position={[0, 0, -T / 2 - FACE_GAP]}>
          {backTex ? (
            <meshBasicMaterial map={backTex} />
          ) : (
            <meshStandardMaterial map={brushed} metalness={0.72} roughness={0.4} color="#c9ced6" />
          )}
        </mesh>
      )}
    </group>
  );
};

export type CardGLProps = {
  /** 表面に貼る作品画像URL */
  frontUri: string;
  /** 隣の札の作品画像。先に読み込ませておき、札が入れ替わっても読み込み待ちを作らない */
  preloadUris?: string[];
  /** レイアウト上の表示サイズ(px) */
  width: number;
  height: number;
  /** 裏面の刻印内容（コレクションの裏面と同デザイン） */
  backData?: CardBackData;
  /**
   * 'spin' = プレイヤー用（常時360°回転・フリップなし・既定）
   * 'flip' = ホーム用（表面=タップで裏返し／裏面=360°回転・再タップで表面へ）
   */
  mode?: 'spin' | 'flip';
  /** HOME専用の切削アルミ仕上げ。既定では他画面の素材を維持。 */
  homeFinish?: boolean;
  /** 裏面デザイン。aluminum=アルミ刻印（既定・ホーム / プレイヤー） / story=フロストのストーリー面（v98） */
  backStyle?: 'aluminum' | 'story';
  /** 厚み比（対カード幅）。既定は v99-tsubasa の 8.5/188.6。プレイヤーは 1mm 相当 0.016 を指定 */
  depthRatio?: number;
  /**
   * カードを収める枠（＝参照のデバイス枠）の実寸(px)。
   * 裏面の拡大率 S と持ち上げ量を参照どおり枠基準で決めるために使う。
   * 未指定なら参照の既定値（S=1.28 / 持ち上げ 0.0806）へフォールバック。
   * ※毎レンダーで新しいオブジェクトを渡さないこと（useMemo 推奨）
   */
  frame?: { width: number; height: number };
  /**
   * 裏面（フリップ後）の表示倍率を明示指定する。未指定なら frame から
   * 参照どおり算出する（computeBackScale）。PlayerScreen は「裏面の絶対サイズを
   * ホームと揃える」ために自前で逆算した値を渡すので、その上書き用。
   */
  backScale?: number;
  /** flip モードで表↔裏が切り替わったとき（親が横スクロール可否を切替える用） */
  onFlipChange?: (flipped: boolean) => void;
  /**
   * 裏面のカードを表へ戻す合図。**値が変わるたび**に flipToFront する
   * （数そのものに意味は無い）。ホームで裏面を横スワイプしたとき、親から
   * 「表へ戻して次の曲へ送る」を起こすために使う（2026-09-23）。
   * 関数ではなく数にしているのは、親が毎レンダー新しい関数を渡して
   * React.memo を壊すのを避けるため。
   */
  closeSignal?: number;
  /**
   * 表面に新しい作品画像を出し終えたとき（読み込み済みで、いまその 1 枚が
   * 見えている）に uri を渡して呼ぶ。ホームはこれを待ってから、中央の描き手を
   * 輪の札から CardGL へ戻す（2026-09-23）。出す前に戻すと、1 フレームだけ
   * 前の曲の絵が中央に出る。
   */
  onFrontShown?: (uri: string) => void;
  /** 背面レイヤー追従用（任意・度 / px） */
  rotationOut?: SharedValue<number>;
  /** フリップ進捗 0=表(2D) / 1=裏(3D)。接地影の縮小追従などに使う */
  flipProgressOut?: SharedValue<number>;
  dragXOut?: SharedValue<number>;
  /**
   * 購入トランジションの「シアンの呼吸」進捗（0=平常 / 1=ピーク）。
   * カード枠（内側1pxのシアン）と靄（外周のシアングロー2層）が同時に灯る。
   */
  purchaseGlow?: SharedValue<number>;
  /**
   * 裏面の「作家名 ›」をタップしたときに呼ぶ（未指定ならタップは従来どおり
   * 常に flipToFront になり、作家名だけの特別扱いはしない）。
   * ヒットテストは cardBackTexture.ts の ARTIST_HIT_ZONE（UV座標）を
   * カードの実寸へスケールした近似矩形で行う（実機調整ポイント）。
   */
  onArtistPress?: () => void;
  /**
   * 初回だけの案内（少し傾いて戻る）を親から起こす窓口。CardGL が中身を入れる。
   * 数や関数を props で渡すとカード層が描き直されるので、変わらない ref で渡す。
   */
  hintRef?: React.MutableRefObject<(() => void) | null>;
  style?: StyleProp<ViewStyle>;
};

export const CardGL: React.FC<CardGLProps> = ({
  frontUri,
  preloadUris,
  width,
  height,
  backData,
  mode = 'spin',
  homeFinish = false,
  backStyle = 'aluminum',
  depthRatio = DEPTH_RATIO,
  frame,
  backScale: backScaleProp,
  onFlipChange,
  closeSignal,
  onFrontShown,
  rotationOut,
  flipProgressOut,
  dragXOut,
  purchaseGlow,
  onArtistPress,
  hintRef,
  style,
}) => {
  const spin = useRef<SpinState>({
    q: new THREE.Quaternion(),
    vx: 0,
    vy: 0,
    dragging: false,
    target: null,
    animating: false,
    scale: FRONT_SCALE,
    startScale: FRONT_SCALE,
    finalScale: FRONT_SCALE,
    lift: 0,
    startLift: 0,
    finalLift: 0,
    fy: 0,
    fx: 0,
    tfy: 0,
    tfx: 0,
    fvy: 0,
    fvx: 0,
    qq: 0,
    tqq: 0,
    mode: 'idle',
    closeElapsed: 0,
    flipAnim: false,
    fyV: 0,
    qqV: 0,
    peekT: 0,
    preLanded: false,
  });
  const last = useRef({ x: 0, y: 0 });
  const moved = useRef(false);
  // 参照 move() と同じ 120ms のローリング窓。PanResponder の g.vx/g.vy は
  // 直近1イベントの瞬時速度でばらつきが大きく、同じフリックでも回転量が
  // 揃わなかった。窓で平均した速度を使う。
  const samples = useRef<{ t: number; x: number; y: number }[]>([]);
  const pushSample = (dx: number, dy: number) => {
    const tn = nowMs();
    const arr = samples.current;
    arr.push({ t: tn, x: dx, y: dy });
    while (arr.length && tn - arr[0].t > VEL_WINDOW_MS) arr.shift();
  };
  /** 窓の両端から px/ms を出す。サンプルが足りなければ null（＝慣性なし） */
  const windowVelocity = (): { vx: number; vy: number } | null => {
    const arr = samples.current;
    if (arr.length < 2) return null;
    const a0 = arr[0];
    const a1 = arr[arr.length - 1];
    const dt = Math.max((a1.t - a0.t) / 1000, 0.001);
    return { vx: (a1.x - a0.x) / dt, vy: (a1.y - a0.y) / dt };
  };

  // GL 再描画の起こし役（CardMesh が invalidate を差し込む）
  const glKick = useRef<() => void>(() => {});

  // タップ位置（ラッパー View 左上基準）。作家名の当たり判定に使う。
  // locationX は「触れた最深の View」基準になりうるので pageXY - 実測原点で出す。
  const wrapRef = useRef<View>(null);
  const wrapOrigin = useRef({ x: 0, y: 0 });
  const tapPos = useRef({ x: 0, y: 0 });
  // 作家名の当たり判定に要る最新値。pan（PanResponder）の依存配列を
  // 軽くするため（毎レイアウト変更でハンドラを張り直したくない）、
  // 値そのものではなく ref 経由で読む。実際の書き込みは backScale/liftPx が
  // 出そろった後（このコンポーネント下部）で行う。
  const hitTestRef = useRef({
    width,
    height,
    backScale: 1,
    liftPx: 0,
    onArtistPress,
    artist: backData?.artist as string | undefined,
  });
  // 表面 Pressable の押し始め（page 座標）。離した位置との距離でタップか決める
  const pressStart = useRef({ x: 0, y: 0 });
  const measureWrap = () => {
    wrapRef.current?.measureInWindow((x, y) => {
      wrapOrigin.current = { x, y };
    });
  };

  // オーラの明滅（裏返しと同時にフェードアウト・参照 fadeAura）
  // 回転角の出力先。呼び出し側が受け取らない場合（プレイヤーの spin モード）は
  // 内部の SharedValue を使い、CardMesh からの書き込みは常に 1 本で済ませる。
  const rotInternal = useSharedValue(0);
  const rotSV = rotationOut ?? rotInternal;

  // ── フリップ状態は CardGL 内部で完結させる ──
  // 親（FlatList のセル）経由で状態を渡すと、リストのセル再レンダー最適化に
  // 阻まれて反映されないことがあるため、この中で setState → 即座に自分が
  // 再レンダー → スラープ開始、という閉じた経路にする。
  const isFlip = mode === 'flip';
  const [flipped, setFlipped] = useState(false);

  // ── 表面オーバーレイ（実機でタップが確実に反応する方式・794793f で実証済み）──
  // GL キャンバス上の「透明タップ領域」は実機で反応しないことがあるため、
  // 表面のあいだは実体のあるオーバーレイ（作品画像そのもの＝v98の表面と同一の
  // 見た目）を Pressable で重ね、これをタップ受けにする。
  //   タップ → オーバーレイを外して GL のフリップ（表→裏）を見せる
  //   裏面タップ → GL が正面へ戻り切った瞬間（CardMesh の onClosed）に復帰
  //
  // 復帰タイミングを固定タイマー（旧 550ms）から実測の着地へ変えている。
  // タイマーだと端末の描画速度で早すぎ／遅すぎが起き、GL カードと
  // オーバーレイの二重表示や一瞬の抜けが「戻りのガタつき」に見えていた。
  // タイマーは着地イベントが来なかった場合の保険としてのみ残す。
  const [overlayVisible, setOverlayVisible] = useState(isFlip);
  const overlayTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (overlayTimer.current) clearTimeout(overlayTimer.current); }, []);

  // ── 表面の絵の差し替え（札の入れ替わりで前の絵が残らないようにする）──
  //
  // ホームの表面は、GL のテクスチャではなくこのオーバーレイの <Image> 1枚。
  // RN の Image は source の uri を差し替えても、新しいビットマップが用意
  // できるまで**前の絵を出したまま**で、用意できた瞬間に無変化で入れ替わる。
  // そのため札の入れ替わりの直後だけ、中央に前の札の絵が数フレーム残って
  // 見えていた（2026-09-12 の実機収録で 2 フレーム＝約33ms を確認）。
  //
  // 「読み込めてから入れ替える」だけでは直らない。待っているあいだ中央に出る
  // のは結局その前の絵で、症状そのものだからである（最初の手当てで実証）。
  //
  // 直し方は、待たなくてよい状態を作っておくこと。**隣の札の絵も、はじめから
  // 不透明度 0 で重ねて載せておく**。uri で key を付けてあるので、札が入れ
  // 替わった瞬間にネイティブの Image ビューは作り直されず、復号済みの
  // ビットマップを持ったまま不透明度が 0→1 になるだけで済む。読み込みは
  // スワイプが始まるより前に終わっているので、入れ替えは 1 フレームで完結する。
  const loadedRef = useRef<Set<string>>(new Set());
  const [, bumpLoaded] = useReducer((n: number) => n + 1, 0);
  // 直前に出していた絵。frontUri がまだ読めていないときだけ、これで場を持たせる
  const lastShownRef = useRef(frontUri);
  const shownUri = loadedRef.current.has(frontUri) ? frontUri : lastShownRef.current;
  useEffect(() => {
    lastShownRef.current = shownUri;
  }, [shownUri]);
  // 裏返しのあいだもオーバーレイは外さず（不透明度 0・タップ無効で）残すので、
  // 読み込み済みの記録はそのまま使える。以前は裏返すたびにオーバーレイごと
  // 外していたため、表へ戻って着地した瞬間に <Image> が作り直され、復号が
  // 終わるまでの数フレーム、下地の無地（CARD_PLACEHOLDER）がフェードインして
  // 「表に戻った直後に絵が一瞬消える」ように見えていた（2026-10-15 実機収録）。
  const handleFrontLoaded = (uri: string) => {
    if (loadedRef.current.has(uri)) return;
    loadedRef.current.add(uri);
    // いま出したい絵が読めたのなら、その場で描き直して入れ替える
    if (uri === frontUri) {
      bumpLoaded();
      // 起動直後の最初のカードだけ、下の useEffect が発火しない（次のコメント参照）。
      // ここで直接呼んでおけば、その穴を埋められる。
      onFrontShown?.(uri);
    }
  };
  // 新しい絵を出し終えたことを親へ知らせる（読み込み済みの 1 枚が表に出たとき）。
  //
  // ★ これだけでは起動直後の最初のカードで発火しない（2026-09-23 実機収録で
  //   発見）。lastShownRef の初期値が frontUri 自身なので、shownUri は
  //   マウント直後からすでに frontUri と等しく、読み込みが済んで再描画されても
  //   「値としては変わらない」ため、この effect の依存 [shownUri, frontUri] は
  //   動かず React が再実行しない。
  //   結果: 親の glOn（輪の札 ↔ CardGL の入れ替え）が 1 にならず、最初のカードは
  //   ずっと輪の札（2D）が前面に出たまま。フリップすると、その裏で GL の裏面
  //   （アルミ＋刻印・1.28倍に拡大）だけが正しく回っており、手前の縮んだ
  //   輪の札と二重写しになって「裏面が小さな表の絵に縁取られる」形に見えた。
  //   直しは handleFrontLoaded 側（読み込みが実際に済んだ瞬間）に置いた。
  useEffect(() => {
    if (shownUri === frontUri && loadedRef.current.has(frontUri)) onFrontShown?.(frontUri);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownUri, frontUri]);
  // 表面に載せる絵の一覧（重複は落とす）。先頭から順に重なり、shownUri だけが見える。
  const frontLayers = useMemo(() => {
    const list = [lastShownRef.current, frontUri, ...(preloadUris ?? [])];
    return list.filter((u, i) => !!u && list.indexOf(u) === i);
    // shownUri を依存に入れて、出す絵が変わるたび並びを組み直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frontUri, preloadUris, shownUri]);

  // 復帰時の短いクロスフェード（GL 面 → オーバーレイの差をならす）
  const overlayOpacity = useSharedValue(1);
  // 表へ戻る間（と初回の案内の傾き）は、時間ではなく**傾き**で 2D の絵を重ねる（2026-10-15）。
  // GL の表面と RN の <Image> は、実機でわずかに明るさ・鮮明さが違う（録画で GL 側が
  // 1〜2 割暗い）。時間で切り替えると、どれだけ短く／長くしても正面で段差が出た。
  // 傾き OVERLAY_RAMP_DEG → 0° に合わせて 0 → 1 にすると、回りながら溶け込むので段差にならない
  const returning = useSharedValue(0);
  // 一度でも重ね始める角度より大きく傾いたか（初回の案内は 0° から傾き始めるので、
  // 傾く前に「正面に着いた」と取り違えないための目印）
  const rampArmed = useSharedValue(0);
  // 正面に着いたら（傾きがほぼ 0）、傾きで重ねるのをやめて不透明のまま固定する。
  // 残しておくと、ホームの横送りなど別の理由で傾きが動いたときに絵が薄くなる
  useAnimatedReaction(
    () => rotSV.value,
    (deg) => {
      if (returning.value < 0.5) return;
      if (deg > OVERLAY_RAMP_DEG) rampArmed.value = 1;
      else if (rampArmed.value > 0.5 && deg < 0.3) {
        overlayOpacity.value = 1;
        returning.value = 0;
        rampArmed.value = 0;
      }
    },
  );
  const overlayStyle = useAnimatedStyle(() => {
    if (returning.value > 0.5) {
      const ramp = 1 - rotSV.value / OVERLAY_RAMP_DEG;
      return { opacity: ramp <= 0 ? 0 : ramp >= 1 ? 1 : ramp };
    }
    return { opacity: overlayOpacity.value };
  });

  const clearOverlayTimer = () => {
    if (overlayTimer.current) { clearTimeout(overlayTimer.current); overlayTimer.current = null; }
  };

  // 着地イベントと保険タイマーの二重発火を防ぐ（フェードのやり直しを起こさない）
  const overlayShown = useRef(isFlip);
  const showOverlay = () => {
    clearOverlayTimer();
    if (overlayShown.current) return;
    overlayShown.current = true;
    overlayOpacity.value = withTiming(1, { duration: OVERLAY_FADE_MS });
    setOverlayVisible(true);
  };

  // 最後の砦: 表に戻ったのに 2D オーバーレイが復帰していない状態を残さない。
  // 着地イベント（onClosed）と 900ms タイマーの両方を取りこぼしても、ここで
  // 必ず不透明の <Image> に戻す。GL 面が見えっぱなしだと、タップ受けの
  // Pressable ごと失われて次のフリップも効かなくなる。
  // 900ms + フェード 140ms より後に置く。
  useEffect(() => {
    if (!isFlip || flipped) return;
    const id = setTimeout(() => {
      overlayShown.current = true;
      overlayOpacity.value = withTiming(1, { duration: OVERLAY_FADE_MS });
      setOverlayVisible(true);
    }, 1200);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFlip, flipped]);

  // 参照 _dv3d は mode を同期に持つため、開いた直後の2打目も確実に close へ届く。
  // アプリ側は flipped(state) 頼みだったので、React のコミット前に来た2打目が
  // まだ表面の Pressable に吸われて消えていた。mode を ref で先に確定させる。
  const flipToBack = () => {
    const s = spin.current;
    if (s.mode !== 'idle') return; // 参照: open は idle からのみ
    glKick.current();
    s.mode = 'open';
    clearOverlayTimer();
    returning.value = 0;
    rampArmed.value = 0;
    overlayOpacity.value = 0; // オーバーレイを透明にして GL のフリップを見せる（外さない）
    overlayShown.current = false;
    setOverlayVisible(false); // タップ受けを GL 側（裏面）へ渡す
    setFlipped(true);
    onFlipChange?.(true);
  };
  const flipToFront = () => {
    const s = spin.current;
    if (s.mode !== 'open') return; // 参照: closing 中のタップは無視される
    glKick.current();
    s.mode = 'closing';
    s.closeElapsed = 0;
    s.preLanded = false;
    setFlipped(false);
    // 横スワイプ（曲切替）は戻り始めた時点で解禁する。戻り切るまで待つと
    // 「2Dに戻ったのにスワイプが効かない」空白が出る。
    onFlipChange?.(false);
    overlayOpacity.value = 0;
    returning.value = 1; // ここからは傾きで重ねる（overlayStyle）
    // showOverlay は overlayShown で二重発火を弾く。ここで false に戻して
    // おかないと、開く経路が flipToBack を通らなかった場合に「透明のまま
    // 復帰済み扱い」で取り残され、GL 面が見えっぱなしになる。
    overlayShown.current = false;
    // 保険: 着地イベントが来ないまま 900ms 経ったら強制復帰
    clearOverlayTimer();
    overlayTimer.current = setTimeout(showOverlay, 900);
  };

  // 初回だけの「傾けられる」の案内（2026-09-24）。表のまま少し傾いて、表へ戻る。
  // 表へ戻る仕組み（closing → 着地で 2D の絵へ戻す）をそのまま使う。
  // 表の絵を GL がまだ読めていないとき・表で静止していないときは何もしない。
  const peek = () => {
    const s = spin.current;
    if (!isFlip || s.mode !== 'idle' || !frontReady) return;
    glKick.current();
    s.mode = 'closing';
    s.closeElapsed = 0;
    s.preLanded = false;
    s.peekT = PEEK_HOLD_S;
    clearOverlayTimer();
    overlayOpacity.value = 0;
    returning.value = 1;
    overlayShown.current = false;
    setOverlayVisible(false);
    s.tfy = PEEK_YAW;
    s.tfx = 0;
    s.tqq = 0;
    s.fvx = 0;
    s.fvy = 0;
    s.flipAnim = true;
    s.fyV = 0;
    s.qqV = 0;
    // 保険: 着地が来なくても 2D の絵へ戻す
    overlayTimer.current = setTimeout(showOverlay, 2200);
  };
  if (hintRef) hintRef.current = peek;

  // 親からの「表へ戻して」（裏面を横スワイプしたとき）。開いていなければ
  // flipToFront 自身が何もしないので、初回や表向きのときは無害。
  const closeSignalSeen = useRef(closeSignal);
  useEffect(() => {
    if (closeSignal === closeSignalSeen.current) return;
    closeSignalSeen.current = closeSignal;
    flipToFront();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closeSignal]);

  // flipped の変化でフリップ演出を仕込む（参照 _dv3d の open() / close() 移植）。
  //   開く: 姿勢を毎回 0 にリセットしてから 0→π へ（参照 1913行
  //         angX=0;tAngX=0;angY=0;tAngY=π;vel=0;q=0;tq=1）。リセットするから
  //         何度開いても同じ回り方になる＝「不安定」の解消。
  //   戻す: ヨーを最寄りの全回転 k·2π へスナップして戻す（参照 close() 1881行）。
  //         裏面で何周回していても最短の正面へ着地する。
  useEffect(() => {
    if (!isFlip) return;
    const s = spin.current;
    if (flipped) {
      s.fy = 0;
      s.tfy = Math.PI;
      s.fx = 0;
      s.tfx = 0;
      s.qq = 0;
      s.tqq = 1;
    } else {
      s.tfy = Math.round(s.fy / (2 * Math.PI)) * 2 * Math.PI;
      s.tfx = 0;
      s.tqq = 0;
    }
    s.fvx = 0;
    s.fvy = 0;
    s.dragging = false;
    // 裏返す・表へ戻すのはばねで（止まった所から動き出し、着地で小さく揺れる）
    s.flipAnim = true;
    s.fyV = 0;
    s.qqV = 0;
    s.peekT = 0;
    // 落影は useFrame が表向き度から毎フレーム決める（ここでは触らない）
  }, [flipped, isFlip]);

  // spin モード=常時回転可 / flip モード=裏面のときだけ回転可
  const canRotate = isFlip ? flipped : true;

  // タップ（フリップ）と回転を1つの PanResponder で受ける。
  // 以前は表面のタップを「GL キャンバスに重ねた透明 Pressable」で受けていたが、
  // 実機で R3F Canvas 側のタッチ処理と競合してタップが落ちる事象があったため、
  // 再生画面で実績のあるラッパー View への直接装着方式に統一した。
  //   表面: 開始のみ主張（タップ検出）。移動は主張しない＝横スワイプは
  //         FlatList（曲切替）が奪える（terminationRequest も許可）。
  //   裏面: 移動も主張して全方向回転。スクロールへは明け渡さない。
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_e, g) => canRotate && Math.abs(g.dx) + Math.abs(g.dy) > 2,
        onPanResponderTerminationRequest: () => !canRotate,
        // Android では、既定（true）のままだとここで指を受け取った時点で、親の横スワイプ
        // （RNGH の Pan）が取り消される。表面ではスワイプを親に任せるので占有しない。
        // 描画キャンバスがカードより大きく、左右の余白の指もここへ届くため、余白から
        // 始めたスワイプが効かないことがあった（2026-12-31 実機で確認）
        onShouldBlockNativeResponder: () => canRotate,
        onPanResponderGrant: (e) => {
          glKick.current(); // demand ループを起こす（以後は useFrame が自走）
          const s = spin.current;
          s.dragging = canRotate;
          s.vx = 0;
          s.vy = 0;
          if (canRotate) {
            s.flipAnim = false;
            s.fyV = 0;
            s.qqV = 0;
          }
          // 参照 down() は慣性を必ず 0 にする。flip 用も消さないと、回っている
          // カードを指で押さえても前のフリックの勢いが生き残る。
          s.fvx = 0;
          s.fvy = 0;
          last.current = { x: 0, y: 0 };
          moved.current = false;
          samples.current = [];
          pushSample(0, 0);
          // タップ位置はラッパー左上基準へ直す（作家名の当たり判定に使う）
          tapPos.current = {
            x: e.nativeEvent.pageX - wrapOrigin.current.x,
            y: e.nativeEvent.pageY - wrapOrigin.current.y,
          };
        },
        onPanResponderMove: (_e, g) => {
          if (Math.abs(g.dx) + Math.abs(g.dy) > TAP_SLOP) moved.current = true;
          if (!canRotate) return; // 表面: ドラッグは親の曲切替に任せる
          const ddx = g.dx - last.current.x;
          const ddy = g.dy - last.current.y;
          last.current = { x: g.dx, y: g.dy };
          if (isFlip) {
            // flip モード: 参照 move()。横=ヨー / 縦=ピッチ(±0.38・感度は横の半分)
            const s = spin.current;
            s.tfy += ddx * FLIP_DRAG_SENS;
            // 横の動きが勝っている間は縦の傾きを与えない（重み = |dy|/(|dx|+|dy|)）。
            // 参照のカルーセルが |ax|>=|ay| で軸を決めているのと同じ考え方を、
            // 段差の出ない連続値にしたもの。真横に払えば 0、真下へ引けば 1。
            const ax = Math.abs(ddx);
            const ay = Math.abs(ddy);
            const pitchW = ax + ay > 0 ? ay / (ax + ay) : 0;
            // 望みの対応は 上スワイプ→上端が奥 / 下スワイプ→上端が手前（裏面で確定済み）。
            // 裏面が手前（ヨー≒180°）では姿勢が Ry(π)·Rx(θ) となり X 回転の見え方が
            // 鏡像になるので符号を反転する。横に回して表面が手前に来ているとき
            // （cos(ヨー)>0）は反転しない。以前は常に反転していたため、表面だけ
            // 上下の傾きが逆になっていた（2026-11-30 代表指摘「裏が正しい」）。
            s.tfx = Math.max(
              -FLIP_PITCH_MAX,
              Math.min(FLIP_PITCH_MAX, s.tfx + pitchSign(s.fy) * ddy * FLIP_PITCH_SENS * pitchW),
            );
          } else {
            // spin モード: 指の移動ベクトルどおりに回す（横=Y軸 / 縦=X軸 / 斜め=合成軸）
            applySpin(spin.current.q, ddy * SENS, ddx * SENS);
          }
          pushSample(g.dx, g.dy);
          if (dragXOut) dragXOut.value = g.dx;
        },
        onPanResponderRelease: (_e, g) => {
          const s = spin.current;
          s.dragging = false;
          // タップ判定は参照 up() と同じユークリッド距離 <10px（1877行 tapDist<10）。
          // 以前の |dx|+|dy|>4 は実機の指ブレで超えやすく、裏面で「タップしたのに
          // ドラッグ扱いになり正面へ戻れない」原因だった。
          const isTap = Math.hypot(g.dx, g.dy) < TAP_DIST;
          if (isTap && isFlip) {
            // 参照 up(): tapDist<10 かつ mode==='open' のときだけ反応する。
            // closing 中とカルーセル整定中は無視（＝再オープンに化けない）。
            if (s.mode === 'open') {
              // 作家名の直後の "›" だけは表へ戻さず、作家画面へ遷移させる（名前は対象外）
              // （2026-09-19 指示で復活。以前は「裏面はどこを突いても表へ戻す
              // だけ」だった）。ヒットテストは平面近似なので、カードが
              // Q_BACK からある程度以上傾いているとき（ARTIST_HIT_TILT_MAX
              // 超）は誤判定を避けて通常のフリップに倒す。
              const ht = hitTestRef.current;
              const artistHit =
                !!ht.onArtistPress &&
                angleToQBack(s.q) <= ARTIST_HIT_TILT_MAX &&
                isArtistNameHit(tapPos.current.x, tapPos.current.y, ht.width, ht.height, ht.backScale, ht.liftPx, ht.artist);
              if (artistHit) {
                ht.onArtistPress!();
              } else {
                flipToFront();
              }
            } else if (s.mode === 'idle') {
              flipToBack();
            }
          } else if (!isTap && canRotate) {
            // 参照 up(): 直近 120ms の窓から px/s を出す（g.vx は瞬時値なので使わない）
            const v = windowVelocity();
            if (!v) {
              // サンプルが足りない（＝ほぼ動いていない）。前のフリック値を
              // 残さず 0 にする。残すと「ゆっくり動かして離したのに前の勢いで
              // 回り続ける」状態になる。
              s.fvy = 0;
              s.fvx = 0;
              s.vx = 0;
              s.vy = 0;
            } else {
              if (isFlip) {
                // px/s → rad/s。ピッチは感度半減＋±2 clamp（参照 v101）
                s.fvy = Math.max(-FLIP_VEL_MAX, Math.min(FLIP_VEL_MAX, v.vx * FLIP_DRAG_SENS));
                // ドラッグ中と同じ軸重み。横へ払った勢いが縦の傾きに化けない
                const avx = Math.abs(v.vx);
                const avy = Math.abs(v.vy);
                const pw = avx + avy > 0 ? avy / (avx + avy) : 0;
                // ドラッグと同じ符号（裏面が手前なら反転・表面が手前ならそのまま）
                s.fvx = Math.max(
                  -FLIP_PITCH_VEL_MAX,
                  Math.min(FLIP_PITCH_VEL_MAX, pitchSign(s.fy) * v.vy * FLIP_PITCH_SENS * pw),
                );
              } else {
                // spin モード: px/s → 度/秒 で慣性回転
                s.vx = v.vy * SENS;
                s.vy = v.vx * SENS;
              }
            }
          }
          samples.current = [];
          if (dragXOut) dragXOut.value = withSpring(0, { damping: 16, stiffness: 120 });
        },
        onPanResponderTerminate: () => {
          spin.current.dragging = false;
          if (dragXOut) dragXOut.value = withSpring(0, { damping: 16, stiffness: 120 });
        },
      }),
    // タップの分岐は spin.current.mode（ref）を見るので flipped の再生成は不要だが、
    // canRotate は onMoveShouldSetPanResponder で参照するため依存に残す。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canRotate, dragXOut, isFlip],
  );

  // 描画キャンバスはカードの対角線サイズの正方形にし、レイアウト枠から
  // はみ出して重ねる。横長の向き（90°回転など）でもカードの長辺が
  // 収まり、端で切れない。カメラ距離を D/height 倍して見かけの
  // カードサイズは従来と同一に保つ。
  // 拡大（backScale）と持ち上げを含めて、回転中の対角線が切れないだけの
  // 正方形キャンバスを確保する。
  // 参照どおり枠基準でクランプした拡大率・持ち上げ量（未指定時は参照既定値）
  const backScale = useMemo(() => {
    if (backScaleProp == null) return computeBackScale(frame, width, height);
    // 明示指定は「他画面と裏面の実寸を揃える」ための上書き。ただし親が
    // overflow:hidden でクリップすることがある（PlayerScreen の cardArea）ので、
    // 枠に収まる上限（参照 _dv3d.layout と同じ 枠高*0.82）は超えさせない。
    // これが無いと裏面の上辺が水平に切れる。
    if (!frame || frame.height <= 0) return backScaleProp;
    return Math.min(backScaleProp, (frame.height * 0.82) / height);
  }, [backScaleProp, frame, width, height]);
  const backLiftRatio = useMemo(() => computeBackLiftRatio(frame, height), [frame, height]);
  const liftPx = height * backLiftRatio;
  // hitTestRef（作家名タップの判定に使う最新値）は pan より前で宣言している
  // （下記）。ここで最新値を書き込む。
  hitTestRef.current = { width, height, backScale, liftPx, onArtistPress, artist: backData?.artist };
  // backScale<1 でも回転時の対角線は縮まないので 1 を下回らせない
  const D = Math.ceil(Math.hypot(width, height) * Math.max(1, backScale) + liftPx * 2) + 8;
  // 対角線の正方形が要るのは spin モード（トラックボール自由回転）だけ。
  // flip はヨー回転なので横幅は詰められる（投影幅は最大でもカード幅どまり）。
  //
  // ただし縦は詰めてはいけない。ヨーで手前に来た辺は遠近で拡大され（camZ と
  // カード半幅から最大 1.17 倍）、さらに裏面は 1.28 倍＋持ち上げが乗る。
  // 実測で上辺が水平に切れていた（Pixel 6・キャンバス上辺 202dp で clip）。
  // 縦は元の安全な値をそのまま使い、横だけ削る。
  const CW = isFlip ? Math.ceil(width * Math.max(1, backScale) * 1.25) + 16 : D;
  const CH = D;

  // カメラ距離は幾何から逆算する。
  //   見かけのカード高(px) = D * (H_world / 可視world高)、可視world高 = 2*camZ*tan(FOV/2)
  //   これを height に一致させる camZ = D * H_world / (height * 2*tan(FOV/2))
  // 旧実装は係数 3.4 の決め打ちで、FOV=40 の正解 2.6788 とずれていたため
  // GL カードがレイアウト枠の 78.8% でしか描かれず、表面オーバーレイ(RN Image)
  // からフリップへ移る瞬間にカードが縮んで見えていた。
  // FOV は垂直画角なので、キャンバスの「高さ」で逆算する。
  //
  // 合わせる面は z=0 ではなく **表の面**（厚みの半分＋FACE_GAP だけ手前）。z=0 で
  // 合わせていた頃は表の面が約 0.3% 大きく映り、表面オーバーレイ（RN Image）の外へ
  // GL のカードが 1px ほどはみ出していた。隣の札（CardFace）にはそのはみ出しが無い
  // ので、送った札が中央で本物のカードに入れ替わる瞬間、毎回カードが 1px 膨らんで
  // 縁がちらついていた（2026-09-22 実機収録: 幅 +2.1px・高さ +2.8px @3x）。
  const faceZ = (W * depthRatio) / 2 + FACE_GAP;
  const camZ = (CH * H) / (height * 2 * Math.tan((FOV * Math.PI) / 180 / 2)) + faceZ;

  // ── A-3: Canvas へ渡すオブジェクトを固定する ──
  // インラインのリテラルだと毎レンダーで別物になり、R3F の CanvasImpl が
  // configure() + root.render() でツリーを丸ごと再 reconcile していた。
  // 描画面の大きさ・カメラが変わったら必ず 1 フレーム描き直す（2026-09-25）。
  // frameloop="demand" なので、止まっている間に置き場の大きさだけが変わると、
  // 前の大きさで描いた絵が引き伸ばされて残り、平面の絵の後ろからはみ出して
  // カードが二重に見えていた（再生画面で曲を送ったとき）
  useEffect(() => {
    glKick.current();
    const id = requestAnimationFrame(() => glKick.current());
    return () => cancelAnimationFrame(id);
  }, [CW, CH, camZ]);

  const canvasStyle = useMemo(
    () => ({
      position: 'absolute' as const,
      left: (width - CW) / 2,
      top: (height - CH) / 2,
      width: CW,
      height: CH,
      backgroundColor: 'transparent',
    }),
    [width, height, CW, CH],
  );
  const cameraCfg = useMemo(
    () => ({ position: [0, 0, camZ] as [number, number, number], fov: FOV }),
    [camZ],
  );
  const glCfg = useMemo(() => ({ alpha: true }), []);

  // ラッパは常に同じ View（要素型を変えると Canvas が再マウントされ
  //   GL 再初期化のちらつきが出るため）。PanResponder は表裏とも常時装着
  //   （表面はタップのみ拾い、ドラッグは親の横スワイプへ明け渡す）。
  const handlers = pan.panHandlers;

  // GL テクスチャ生成完了までのつなぎ表示（表面の作品画像を RN Image で即時に出す）
  const [frontReady, setFrontReady] = useState(false);

  // 表面オーバーレイ（金の内枠・下端シャドウ）を px 基準で描くための実寸
  const cardPx = useMemo(() => ({ width, height }), [width, height]);

  return (
    <View ref={wrapRef} onLayout={measureWrap} style={[{ width, height }, style]} {...handlers}>
      {/* 購入時の靄（外周シアングロー2層）。カードより背面 */}
      {purchaseGlow && (
        <PurchaseGlow layer="haze" width={width} height={height} progress={purchaseGlow} />
      )}

      {/* pointerEvents="none" は必須。R3F の Canvas は内部で
          onMoveShouldSetPanResponderCapture:()=>true の PanResponder を全面に
          張っており、capture 段階でタッチを奪う。するとラッパー View の
          PanResponder は onMoveShouldSetPanResponder（2px 動いた時）でしか
          responder を取り返せず、指がブレない綺麗なタップは Release まで
          届かない ＝ 裏面をタップしても表へ戻らない事故になる。 */}
      <Canvas
        pointerEvents="none"
        frameloop="demand"
        style={canvasStyle}
        camera={cameraCfg}
        gl={glCfg}
      >
        {/* 透明背景（Skia のオーラ/調律陣を透過させる） */}
        <ambientLight intensity={0.65} />
        <directionalLight position={[2.5, 3, 4]} intensity={1.25} />
        <pointLight position={[-3, 1.5, 3]} intensity={0.8} color="#7fdcf0" />
        <CardMesh
          homeFinish={homeFinish}
          spin={spin}
          kick={glKick}
          frontUri={frontUri}
          backData={backData}
          backStyle={backStyle}
          depthRatio={depthRatio}
          rotationEnabled={canRotate}
          cardPx={cardPx}
          flipDrive={isFlip}
          backWanted={flipped}
          backScale={backScale}
          backLiftRatio={backLiftRatio}
          rotationOut={rotSV}
          flipProgressOut={flipProgressOut}
          onFrontLoaded={() => setFrontReady(true)}
          onClosed={showOverlay}
        />
      </Canvas>

      {/* flip モードの表面: 実体のあるオーバーレイ（v98 表面と同一の作品画像）が
          タップ受けを兼ねる。透明ビューや GL レイヤーのタップ判定に依存しない
          ＝実機で確実に反応する（794793f で実証済みの方式）。
          RN Image は即時表示されるため、GL テクスチャ生成待ちの無地も隠れる */}
      {isFlip && (
        <Animated.View
          pointerEvents={overlayVisible ? 'auto' : 'none'}
          style={[StyleSheet.absoluteFill, overlayStyle]}
        >
          {/* Pressable の onPress は指がカードの矩形内で離れれば、どれだけ動いても
              発火する。横スワイプが縦ブレでカルーセルに取られなかったとき、その
              スワイプが「タップ」になって裏返っていた（2026-09-15）。
              押した位置から TAP_DIST 以上動いたものは裏返さない。 */}
          <Pressable
            style={StyleSheet.absoluteFill}
            onPressIn={(e: GestureResponderEvent) => {
              pressStart.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
            }}
            onPress={(e: GestureResponderEvent) => {
              const dx = e.nativeEvent.pageX - pressStart.current.x;
              const dy = e.nativeEvent.pageY - pressStart.current.y;
              if (Math.hypot(dx, dy) < TAP_DIST) flipToBack();
            }}
          >
            {/* いま出す絵と、隣の札の絵を重ねて載せる。見えるのは shownUri の1枚だけで、
                残りは opacity 0 のまま先に読み込ませておく。札が入れ替わっても
                ビューは作り直されないので、不透明度が入れ替わるだけで済む。 */}
            {/* 絵が届くまでの下地（CardFace と同じ色）。無いと真っ黒な板に見えた */}
            <View
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width,
                height,
                borderRadius: CORNER_RATIO * width,
                backgroundColor: CARD_PLACEHOLDER,
              }}
            />
            {frontLayers.map((uri) => (
              <Image
                key={uri}
                source={{ uri }}
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  width,
                  height,
                  borderRadius: CORNER_RATIO * width,
                  opacity: uri === shownUri ? 1 : 0,
                }}
                resizeMode="cover"
                fadeDuration={0}
                onLoad={() => handleFrontLoaded(uri)}
                onError={() => handleFrontLoaded(uri)}
              />
            ))}
            {/* v99-tsubasa の表面オーバーレイ（面内減光・金の内枠・下端の内側シャドウ） */}
            <CardSurface width={width} height={height} homeFinish={homeFinish} />
          </Pressable>
        </Animated.View>
      )}

      {/* 購入時のカード枠（内側1pxのシアン）。カード面・オーバーレイより前面 */}
      {purchaseGlow && (
        <PurchaseGlow layer="frame" width={width} height={height} progress={purchaseGlow} />
      )}

      {/* spin モード（プレイヤー）: GL テクスチャの読込・アップロード完了までは
          RN Image を重ねて作品画像を即時表示（GL 側はプレースホルダ色のため） */}
      {!isFlip && !frontReady && (
        <>
          <Image
            source={{ uri: frontUri }}
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width,
              height,
              borderRadius: CORNER_RATIO * width,
            }}
            resizeMode="cover"
          />
          <CardSurface width={width} height={height} homeFinish={homeFinish} />
        </>
      )}
    </View>
  );
};

export default CardGL;
