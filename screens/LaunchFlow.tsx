/**
 * LaunchFlow.tsx — 起動〜入口の統合フロー（fr_launch_v5.html の忠実移植）
 * ------------------------------------------------------------------
 * 参照 HTML の 4 モード（new / exist / login / notice）を、実アプリでは
 * セッション・オンボ済み・規約同意状態から App.tsx が決定して渡す。
 *   ・launch : ワードマークのみ 1.2 秒
 *   ・p0     : 初めて登録する人。ログイン画面の上に、支給のオンボーディング（3 枚。
 *              components/onboarding）を重ね、薄れて消えるとログイン画面が現れる
 *   ・entry  : 新規登録の入口（同意のチェック → 新規作成 / Google / Apple）
 *   ・post   : 登録後 3 ステップ（表示名 → 情景 → 無料カード2枚付与）
 *   ・login  : 登録済・セッションなし（メール/パスワード＋Google/Apple）
 *   ・reset  : パスワード再設定（成否を明かさない文面）
 * 規約同意:
 *   ・新規: 入口（entry）の「利用規約とプライバシーポリシーに同意します」チェックボックス。
 *     チェックするまで 新規作成 / Google / Apple は押せない。認証できたら
 *     lib/termsConsent.recordConsent で users/{uid} に同意の版を記録する。
 *   ・既存（改定時の再同意）: ここではなく、アプリ本体の上に出すダイアログ
 *     （components/TermsConsentDialog.tsx。判定は App.tsx の useTermsConsentGate）。
 * 背景は天の川バンド（NebulaBand）。文言は参照 HTML を verbatim 踏襲。
 *
 * 認証: メールは lib/firebaseAuth.signIn、Apple は components/AppleButton、
 *   Google は下部のフック内蔵ボタン（未設定時はクラッシュ回避のため分離）。
 *   新規作成（new）は screens/AuthScreen.tsx（mode="signup"）でメール/パスワード
 *   を収集し signUp を実行、成功後に post（表示名→情景→ギフト）へ進む。
 *   入口の Google/Apple ボタンは従来どおり post を経ずそのままアプリへ入る。
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  View,
  Text,
  Image,

  Pressable,
  ScrollView,
  StyleSheet,
  StatusBar,
  Modal,
  useWindowDimensions,
  NativeSyntheticEvent,
  NativeScrollEvent,
  // 出口の暗転だけは reanimated ではなく RN 本体の Animated で書く（下の leave 参照）。
  // この画面は reanimated の Animated / Easing も使うので別名で取り込む。
  Animated as RNAnimated,
  Easing as RNEasing,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withDelay,
  Easing,
  runOnJS,
} from 'react-native-reanimated';
import Svg, { Defs, RadialGradient as SvgRadial, Stop, Rect, Path } from 'react-native-svg';
import * as Google from 'expo-auth-session/providers/google';
import * as WebBrowser from 'expo-web-browser';

import { NebulaBand } from '../components/NebulaBand';
import { Wordmark } from '../components/Wordmark';
import { AppleButton } from '../components/AppleButton';
import { GoogleIcon } from '../components/icons';
import {
  GOOGLE_WEB_CLIENT_ID,
  GOOGLE_IOS_CLIENT_ID,
  GOOGLE_ANDROID_CLIENT_ID,
  GOOGLE_REDIRECT_URI,
  isGoogleConfigured,
  APPLE_SIGNIN_ENABLED,
} from '../constants/authConfig';
import { signIn, signInWithGoogleToken } from '../lib/firebaseAuth';
import { useLaunchCopy } from '../lib/launchCopy';
import { useI18n } from '../lib/i18n';
import { useTopInset } from '../lib/safeArea';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useHardwareBack } from '../lib/useHardwareBack';
import { AuthScreen } from './AuthScreen';
import Onboarding from '../components/onboarding/src/Onboarding';
import { restoreAudioMode } from '../lib/audio';
import { LegalDocModal, type LegalDocKind } from '../components/LegalDocModal';
import { useRequiredConsent, recordConsent } from '../lib/termsConsent';
import { HOME_INTRO } from '../constants/design-tokens';
import { UiText, UiTextInput } from '../components/text/UiText';

WebBrowser.maybeCompleteAuthSession();

const C = {
  // ページ地。ローンチ〜オンボーディングだけの専用値（flux_ring_launch_onboarding_spec）。
  // app.json の splash/backgroundColor と同じ #0E0C20 にして、ネイティブ起動画面から
  // 継ぎ目なく繋げる。ディスカバー以降は design-tokens.ts の COLOR.bg（#171430）のまま。
  bg: '#0E0C20',
  text: '#ECEEF7',
  sub: '#9498BE',
  dim: 'rgba(148,152,190,0.62)',
  cyan: '#60CEE0',
  fuji: '#C9A8D8', // エラー（藤色）
} as const;

// ── 情景ウォッシュ（sc1/sc2/sc3 のラジアル）: 2.6秒ごとに crossfade ──
const SCENES = [
  [
    { cx: '26%', cy: '30%', rx: '58%', ry: '34%', color: 'rgba(96,206,224,0.16)' },
    { cx: '78%', cy: '22%', rx: '70%', ry: '44%', color: 'rgba(124,98,214,0.20)' },
  ],
  [
    { cx: '74%', cy: '34%', rx: '52%', ry: '30%', color: 'rgba(70,132,224,0.20)' },
    { cx: '22%', cy: '24%', rx: '64%', ry: '40%', color: 'rgba(96,206,224,0.12)' },
  ],
  [
    { cx: '50%', cy: '26%', rx: '66%', ry: '38%', color: 'rgba(124,98,214,0.17)' },
    { cx: '30%', cy: '40%', rx: '44%', ry: '26%', color: 'rgba(96,206,224,0.13)' },
  ],
] as const;

const SceneWash: React.FC<{ index: number }> = ({ index }) => (
  <View style={StyleSheet.absoluteFill} pointerEvents="none">
    {SCENES.map((scene, i) => (
      <SceneLayer key={i} scene={scene} active={i === index} />
    ))}
  </View>
);

const SceneLayer: React.FC<{ scene: readonly { cx: string; cy: string; rx: string; ry: string; color: string }[]; active: boolean }> = ({
  scene,
  active,
}) => {
  const op = useSharedValue(active ? 1 : 0);
  useEffect(() => {
    op.value = withTiming(active ? 1 : 0, { duration: 1600, easing: Easing.inOut(Easing.ease) });
  }, [active, op]);
  const style = useAnimatedStyle(() => ({ opacity: op.value }));
  const uid = useRef(Math.floor(Math.random() * 1e6)).current;
  return (
    <Animated.View style={[StyleSheet.absoluteFill, style]} pointerEvents="none">
      <Svg width="100%" height="100%">
        <Defs>
          {scene.map((sc, i) => (
            <SvgRadial key={i} id={`sr${uid}-${i}`} cx={sc.cx} cy={sc.cy} rx={sc.rx} ry={sc.ry}>
              <Stop offset="0" stopColor={sc.color} />
              <Stop offset="0.7" stopColor={sc.color} stopOpacity={0} />
            </SvgRadial>
          ))}
        </Defs>
        {scene.map((_, i) => (
          <Rect key={i} x="0" y="0" width="100%" height="100%" fill={`url(#sr${uid}-${i})`} />
        ))}
      </Svg>
    </Animated.View>
  );
};

// ── 作品カード プレースホルダ（.fcard .art）──
const PlaceholderArt: React.FC<{ w: number }> = ({ w }) => {
  const h = w * 1.5;
  const r = w * 0.085;
  return (
    <View style={{ width: w, height: h, borderRadius: r, overflow: 'hidden', ...cardShadow }}>
      <Svg width={w} height={h}>
        <Defs>
          <SvgRadial id="a1" cx="34%" cy="28%" r="62%">
            <Stop offset="0" stopColor="rgba(140,190,255,0.42)" />
            <Stop offset="0.68" stopColor="rgba(140,190,255,0)" />
          </SvgRadial>
          <SvgRadial id="a2" cx="72%" cy="62%" r="70%">
            <Stop offset="0" stopColor="rgba(124,98,214,0.46)" />
            <Stop offset="0.72" stopColor="rgba(124,98,214,0)" />
          </SvgRadial>
        </Defs>
        <Rect x="0" y="0" width={w} height={h} fill="#141534" />
        <Rect x="0" y="0" width={w} height={h} fill="url(#a1)" />
        <Rect x="0" y="0" width={w} height={h} fill="url(#a2)" />
      </Svg>
    </View>
  );
};

// 2枚目の確定カード面（単色＋ロゴ＋調律）
const FlatArtCard: React.FC<{ w: number }> = ({ w }) => {
  const l = useLaunchCopy();
  const h = w * 1.5;
  const r = w * 0.085;
  return (
    <View
      style={{
        width: w,
        height: h,
        borderRadius: r,
        overflow: 'hidden',
        backgroundColor: '#171B3C',
        alignItems: 'center',
        justifyContent: 'center',
        ...cardShadow,
      }}
    >
      <Wordmark width={w * 0.55} color="#ECEEF7" opacity={0.92} />
      <View style={{ width: 30, height: 1, marginVertical: 17, backgroundColor: 'rgba(96,206,224,0.6)' }} />
      <UiText kind="serial" style={{ marginBottom: 7 }}>{l("調律")}</UiText>
      <UiText kind="time" color="#60CEE0">432Hz</UiText>
    </View>
  );
};

const cardShadow = {
  shadowColor: '#000',
  shadowOpacity: 0.5,
  shadowRadius: 22,
  shadowOffset: { width: 0, height: 18 },
  elevation: 12,
};

// ── Google ボタン（フック内蔵・未設定時のクラッシュ回避のため分離）──
const GoogleAuthButton: React.FC<{
  label: string;
  busy: boolean;
  onBusy: (b: boolean) => void;
  onError: (m: string | null) => void;
  onAuthenticated: () => void;
  /** 規約に未同意など、押せない状態（薄く出す） */
  disabled?: boolean;
}> = ({ label, busy, onBusy, onError, onAuthenticated, disabled = false }) => {
  const l = useLaunchCopy();
  const [, response, promptAsync] = Google.useIdTokenAuthRequest({
    webClientId: GOOGLE_WEB_CLIENT_ID || undefined,
    iosClientId: GOOGLE_IOS_CLIENT_ID || undefined,
    androidClientId: GOOGLE_ANDROID_CLIENT_ID || undefined,
    redirectUri: GOOGLE_REDIRECT_URI,
  });
  useEffect(() => {
    if (response?.type === 'success') {
      const idToken = response.params?.id_token;
      if (idToken) {
        onBusy(true);
        // messages.login_provider（確定文言・改変不可）。e?.message はユーザーに見せない。
        signInWithGoogleToken(idToken)
          .then(onAuthenticated)
          .catch(() => onError(l("ログインを完了できませんでした。もう一度お試しください。")))
          .finally(() => onBusy(false));
      }
    } else if (response?.type === 'error') {
      onError(l("ログインを完了できませんでした。もう一度お試しください。"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [response]);
  return (
    <Pressable
      style={({ pressed }) => [s.btn, disabled && s.btnDisabled, pressed && s.btnPressed]}
      onPress={() => {
        onError(null);
        promptAsync();
      }}
      disabled={busy || disabled}
      accessibilityState={{ disabled: busy || disabled }}
    >
      <GoogleIcon size={15} />
      <UiText kind="button" style={s.btnLabel}>{label}</UiText>
    </Pressable>
  );
};

// 社会連携ボタン群（Google / Apple）を共通描画
const SocialButtons: React.FC<{
  googleLabel: string;
  appleLabel?: string;
  busy: boolean;
  setBusy: (b: boolean) => void;
  setError: (m: string | null) => void;
  onAuthenticated: () => void;
  /** 規約に未同意など、押せない状態（入口の同意チェック前） */
  disabled?: boolean;
}> = ({ googleLabel, appleLabel, busy, setBusy, setError, onAuthenticated, disabled = false }) => { const l = useLaunchCopy(); return (
  <>
    {isGoogleConfigured ? (
      <GoogleAuthButton
        label={googleLabel}
        busy={busy}
        onBusy={setBusy}
        onError={setError}
        onAuthenticated={onAuthenticated}
        disabled={disabled}
      />
    ) : (
      <Pressable
        style={[s.btn, { opacity: 0.5 }]}
        onPress={() => setError('Google クライアントIDが未設定です（app.json の extra.googleAuth）')}
        disabled={disabled}
      >
        <GoogleIcon size={15} />
        <UiText kind="button" style={s.btnLabel}>{googleLabel}</UiText>
      </Pressable>
    )}
    {APPLE_SIGNIN_ENABLED && (
      <AppleButton
        label={appleLabel ?? l("Apple でログイン")}
        style={[s.btn, disabled && s.btnDisabled]}
        pressedStyle={s.btnPressed}
        labelStyle={s.btnLabel}
        iconSize={16}
        busy={busy || disabled}
        onBusy={setBusy}
        onError={setError}
        onAuthenticated={onAuthenticated}
      />
    )}
  </>
); };

// ══════════════════════════════════════════════════════════════
// 本体
// ══════════════════════════════════════════════════════════════

/**
 * 初めて登録する人だけに出すオンボーディング。終わったとき・途中で外れたときは、
 * 部品が変えた音の設定を曲の再生用へ戻す。
 */
const FirstRunOnboarding: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const insets = useSafeAreaInsets();
  useEffect(() => () => { restoreAudioMode(); }, []);
  return <Onboarding insets={insets} onDone={onDone} />;
};

/** オンボーディングが画面を覆い終わるまで、下のログイン画面を見せない時間 */
const COVER_MS = 600;

// 'app' = セッション有効 → launch 後そのままアプリへ（exist モード）
export type LaunchScreen = 'p0' | 'login' | 'app';

type Props = {
  /** launch 後に最初に見せる画面（App がセッション状態から決定） */
  initialScreen: LaunchScreen;
  /** セッション有効／認証完了 → アプリへ */
  onEnterApp: () => void;
  /** 新規オンボーディング完了（表示名・情景）→ アプリへ */
  onCompleteSignup: (info: { name: string; scene: string }) => void;
};

type Screen = 'launch' | 'entry' | 'auth' | 'post' | 'login';

export const LaunchFlow: React.FC<Props> = ({
  initialScreen,
  onEnterApp,
  onCompleteSignup,
}) => {
  const [screen, setScreen] = useState<Screen>('launch');
  // オンボーディング（初めて登録する人だけ）。出ている間、下のログイン画面は操作も読み上げもさせない
  const [onboarding, setOnboarding] = useState(false);
  const [covered, setCovered] = useState(initialScreen !== 'p0');
  const { lang } = useI18n();

  // 新規登録の同意（入口のチェックボックス）を、認証できた直後に記録する。
  // 記録する版は、チェックした時点で表示していた legal_docs の版（読めなければ同梱の版）。
  // 書き込みに失敗しても先へは進める。記録が無ければアプリ本体で再同意のダイアログが出る。
  const required = useRequiredConsent();
  const recordSignupConsent = useCallback(() => {
    recordConsent(required.versions, 'signup', lang).catch(() => {});
  }, [required.versions, lang]);

  // ── 出口の暗転 ──
  // アプリ本体へ渡す前に、天の川ごと画面の中身を暗転させる。
  // 以前は LaunchFlow がそのままアンマウントされていたため、ワードマークが
  // 消えたあとも残っていた天の川がカットで唐突に消え、ホーム側の「背景だけ
  // 一瞬出て、いきなり全部出る」の前半をつくっていた。
  //
  // ルート View の地色（#0E0C20）は残したまま中身だけを透かす。ルートごと
  // 透かすと OS のウィンドウ地色が覗いて、別のフラッシュになる。
  //
  // reanimated ではなく RN 本体の Animated を使うのは PR #105 と同じ理由。
  // launch→app の境界でワークレットのシリアライズを走らせない（実機の
  // SIGABRT がこの重なりで再現していた）。
  const leaveOp = useRef(new RNAnimated.Value(1)).current;
  const leaving = useRef(false);
  const leave = useCallback(
    (durationMs: number, done: () => void) => {
      // 連打・多重コールバックで二重に走らせない（onEnterApp は 1 回だけ）
      if (leaving.current) return;
      leaving.current = true;
      RNAnimated.timing(leaveOp, {
        toValue: 0,
        duration: durationMs,
        easing: RNEasing.in(RNEasing.quad),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) done();
        else leaving.current = false; // 中断されたらやり直せるように戻す
      });
    },
    [leaveOp],
  );
  const leaveToApp = useCallback(
    () => leave(HOME_INTRO.launchLeaveMs, onEnterApp),
    [leave, onEnterApp],
  );

  // ── 天の川を出すタイミング ──
  // launch（ワードマークだけの 1.2 秒）では出さない。ここから出していたため、
  // 起動が「黒 → 背景 → 黒 → 順に点灯」となり、背景が一度消える段ができていた。
  // 背景はホームの intro で初めて灯すのが正で、起動フローで先に見せる必要はない。
  //
  // オンボーディング（p0）・ログイン・同意は、画面そのものが天の川を地として
  // 設計されているので、そちらへ移るときに灯す。立ち上がりはホームの空と
  // 同じ長さ・同じイージングにして、起動フロー全体で同じ「灯り方」に揃える。
  //
  // セッション有効でホームへ直行する経路では一度も呼ばれない＝天の川は出ない。
  const skyOp = useRef(new RNAnimated.Value(0)).current;
  const revealSky = useCallback(() => {
    RNAnimated.timing(skyOp, {
      toValue: 1,
      duration: HOME_INTRO.skyMs,
      easing: RNEasing.out(RNEasing.quad),
      useNativeDriver: true,
    }).start();
  }, [skyOp]);

  // ── launch: 1.2秒のフェード後、initialScreen へ ──
  const launchOp = useSharedValue(0);
  useEffect(() => {
    // 0→38%:fade in / 保持 / 100%:fade out（体感1.2秒）
    launchOp.value = withTiming(1, { duration: 460, easing: Easing.out(Easing.ease) });
    launchOp.value = withDelay(
      790,
      withTiming(0, { duration: 410, easing: Easing.in(Easing.ease) }, (fin) => {
        'worklet';
        if (!fin) return;
        // 'app'（セッション有効）は下の timer が暗転ごとアプリへ渡すので、
        // ここでは画面を差し替えるぶんだけを扱う。
        if (initialScreen !== 'app') runOnJS(endLaunch)();
      }),
    );
    // ワードマークが引き始める 790ms に、次の一手を重ねる。
    //   ・'app'（セッション有効）: 同じ 410ms で暗転しきってからホームへ渡す。
    //     背景は出していないので、暗いまま次の intro へ繋がる。
    //   ・それ以外: 天の川を灯し始める。ワードマークの退場と入れ替わりになり、
    //     1.2 秒でオンボーディング／ログインが出る頃には地ができている。
    const id = setTimeout(
      () => {
        if (initialScreen === 'app') leave(410, onEnterApp);
        else if (initialScreen === 'login') revealSky(); // 'p0' は下の covered で灯す
      },
      790,
    );
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const endLaunch = useCallback(() => {
    setOnboarding(initialScreen === 'p0');
    setScreen('login');
  }, [initialScreen]);
  // 覆い終わってから天の川とログイン画面を下に用意する（先に出すと一瞬見えてしまう）
  useEffect(() => {
    if (!onboarding) return;
    const id = setTimeout(() => {
      setCovered(true);
      revealSky();
    }, COVER_MS);
    return () => clearTimeout(id);
  }, [onboarding, revealSky]);
  const launchStyle = useAnimatedStyle(() => ({ opacity: launchOp.value }));

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />
      {/* 出口の暗転レイヤー。天の川もオンボーディングもこの中に入れて、
          アプリへ渡す直前にまとめて暗転させる（leave 参照）。地色は外の
          s.root が持っているので、透けても素の黒は覗かない。 */}
      <RNAnimated.View style={[StyleSheet.absoluteFill, { opacity: leaveOp }]}>
        {/* 天の川。launch のあいだは opacity 0 で、p0 / login へ
            移るときだけ灯す（skyOp 参照）。ホームへ直行する経路では出ない。 */}
        <RNAnimated.View
          style={[StyleSheet.absoluteFill, { opacity: skyOp }]}
          pointerEvents="none"
        >
          <NebulaBand paused={onboarding} />
        </RNAnimated.View>

        {screen === 'launch' && (
          <View style={s.center} pointerEvents="none">
            <Animated.View style={launchStyle}>
              <Wordmark width={210} color={C.text} />
            </Animated.View>
          </View>
        )}

        {screen === 'entry' && (
          <P0
            entryOnly
            onSignup={() => setScreen('auth')}
            onEnterApp={() => {
              // 入口の Google / Apple はチェックボックスに同意してからしか押せない
              recordSignupConsent();
              leaveToApp();
            }}
            onToLogin={() => setScreen('login')}
          />
        )}

        {screen === 'auth' && (
          <AuthScreen
            mode="signup"
            onSwitchMode={() => setScreen('login')}
            onAuthenticated={() => {
              // AuthScreen へは入口の同意チェックを経てしか来ない
              recordSignupConsent();
              setScreen('post');
            }}
          />
        )}

        {screen === 'post' && (
          <PostSteps
            onDone={(info) => leave(HOME_INTRO.launchLeaveMs, () => onCompleteSignup(info))}
          />
        )}

        {screen === 'login' && (
          <View
            style={[StyleSheet.absoluteFill, !covered && { opacity: 0 }]}
            pointerEvents={onboarding ? 'none' : 'auto'}
            accessibilityElementsHidden={onboarding}
            importantForAccessibility={onboarding ? 'no-hide-descendants' : 'auto'}
          >
            <LoginScreen
              onEnterApp={leaveToApp}
              onToSignup={() => setScreen('entry')}
            />
          </View>
        )}
        {onboarding && <FirstRunOnboarding onDone={() => setOnboarding(false)} />}

      </RNAnimated.View>
    </View>
  );
};

// ══════════════ 規約同意のチェックボックス（新規登録の入口）══════════════
// 行全体（四角＋文言）を押すとチェックが切り替わる。文言のうち「利用規約」
// 「プライバシーポリシー」だけは全文を開くリンク（チェックは切り替えない）。
const AgreeCheckbox: React.FC<{
  checked: boolean;
  onToggle: () => void;
  onOpenDoc: (kind: LegalDocKind) => void;
}> = ({ checked, onToggle, onOpenDoc }) => {
  const l = useLaunchCopy();
  const { lang } = useI18n();
  const terms = (
    <Text style={s.agreeLink} onPress={() => onOpenDoc('terms')} suppressHighlighting>
      {l("利用規約")}
    </Text>
  );
  const privacy = (
    <Text style={s.agreeLink} onPress={() => onOpenDoc('privacy')} suppressHighlighting>
      {l("プライバシーポリシー")}
    </Text>
  );
  return (
    <Pressable
      onPress={onToggle}
      hitSlop={6}
      style={s.checkRow}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={l("利用規約とプライバシーポリシーに同意します")}
    >
      <View style={[s.checkBox, checked && s.checkBoxOn]}>
        {checked && (
          <Svg width={12} height={12} viewBox="0 0 12 12">
            <Path d="M2.2 6.3 L4.9 8.9 L9.8 3.4" stroke={C.bg} strokeWidth={1.8} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        )}
      </View>
      {lang === 'ja' ? (
        <UiText kind="sub" style={s.checkText}>{terms}と{privacy}に同意します</UiText>
      ) : (
        <UiText kind="sub" style={s.checkText}>I agree to the {terms} and {privacy}</UiText>
      )}
    </Pressable>
  );
};

// ══════════════ P0 オンボーディング ══════════════
// 新規登録の流れでは最後の「入口」だけを出す（entryOnly）。前の 3 枚は、設定の
// 「はじめての方へ」（IntroPreview）で見られる。
const P0: React.FC<{ onSignup: () => void; onEnterApp: () => void; onToLogin: () => void; preview?: boolean; entryOnly?: boolean }> = ({
  onSignup,
  onEnterApp,
  onToLogin,
  preview = false,
  entryOnly = false,
}) => {
  const l = useLaunchCopy();
  const { width } = useWindowDimensions();
  const { lang, setLang } = useI18n();
  const [pane, setPane] = useState(0);
  const [scene, setScene] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 利用規約・プライバシーポリシーへの同意（新規登録の入口）。チェックするまで
  // 新規作成 / Google / Apple は押せない。全文はリンクから上に重ねて読める
  const [agreed, setAgreed] = useState(false);
  const [doc, setDoc] = useState<LegalDocKind | null>(null);

  // 情景は 1枚目のあいだ 2.6秒ごとに切替
  useEffect(() => {
    const id = setInterval(() => setScene((v) => (v + 1) % 3), 2600);
    return () => clearInterval(id);
  }, []);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.x / width);
    if (i !== pane) setPane(i);
  };

  const cardW = Math.min(188, width * 0.5);

  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable accessibilityRole="button" accessibilityLabel="日本語 / English" onPress={() => setLang(lang === 'ja' ? 'en' : 'ja')} style={{ position: 'absolute', top: 56, right: 24, zIndex: 20, padding: 12 }}><UiText kind="sub">日本語 / English</UiText></Pressable>
      {/* 情景ウォッシュ（1枚目で見える） */}
      <SceneWash index={scene} />

      <ScrollView
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onScroll}
      >
        {!entryOnly && <>
        {/* 1枚目｜用途 */}
        <View style={[s.pane, { width }]}>
          <View style={s.paneBody}>
            <UiText kind="body">{l("世界は、すこし騒がしい。")}{'\n'}{l("だから、持ち歩ける静けさをつくりました。")}</UiText>
            <View style={{ marginTop: 26 }}>
              <Wordmark width={112} color={C.text} opacity={0.9} />
            </View>
          </View>
        </View>

        {/* 2枚目｜所有 */}
        <View style={[s.pane, { width }]}>
          <View style={s.stageArea}>
            <FlatArtCard w={cardW} />
          </View>
          <View style={s.paneBody}>
            <UiText kind="body">{l("一枚ずつ、手作業で周波数を調律した作品を、カードとして所有します。")}{/* p2_sub（確定文言・半角括弧） */}
              <UiText kind="sub">{'\n'}{l("(聴き放題サービスではありません。)")}</UiText>
            </UiText>
          </View>
        </View>

        {/* 3枚目｜再現不能 */}
        <View style={[s.pane, { width }]}>
          <View style={s.trio}>
            <View style={[s.trioCard, { opacity: 0.3, transform: [{ translateY: 10 }, { scale: 0.92 }, { rotate: '-5deg' }] }]}>
              <PlaceholderArt w={104} />
            </View>
            <View style={[s.trioCard, { zIndex: 3, transform: [{ translateY: -8 }, { scale: 1.04 }] }]}>
              <PlaceholderArt w={104} />
            </View>
            <View style={[s.trioCard, { opacity: 0.3, transform: [{ translateY: 10 }, { scale: 0.92 }, { rotate: '5deg' }] }]}>
              <PlaceholderArt w={104} />
            </View>
          </View>
          <View style={s.paneBody}>
            <UiText kind="body">{l("どのカードと出会うかは、")}{'\n'}{l("その日、そのときの、めぐり合わせ。")}{'\n'}{l("一期一会を、お楽しみください。")}</UiText>
            <View style={{ marginTop: 26, alignSelf: 'flex-end' }}>
              <Wordmark width={112} color={C.text} opacity={0.9} />
            </View>
          </View>
        </View>

        </>}

        {/* 4枚目｜入口 */}
        <View style={[s.pane, { width }]}>
          <View style={s.entry}>
            {preview ? <Pressable style={[s.btn, s.btnPri]} onPress={onEnterApp}><UiText kind="button" style={s.btnLabel}>{l("戻る")}</UiText></Pressable> : <>
            <UiText kind="sub" style={s.entryLead}>{l("はじめましょう。")}</UiText>
            <AgreeCheckbox
              checked={agreed}
              onToggle={() => setAgreed((v) => !v)}
              onOpenDoc={setDoc}
            />
            <Pressable
              style={({ pressed }) => [s.btn, s.btnPri, !agreed && s.btnDisabled, pressed && s.btnPressed]}
              onPress={onSignup}
              disabled={!agreed}
              accessibilityState={{ disabled: !agreed }}
            >
              <UiText kind="button" style={s.btnLabel}>{l("新規作成")}</UiText>
            </Pressable>
            <SocialButtons
              googleLabel={l("Google でログイン")}
              busy={busy}
              setBusy={setBusy}
              setError={setError}
              onAuthenticated={onEnterApp}
              disabled={!agreed}
            />
            {error && <UiText kind="sub" style={s.errText}>{error}</UiText>}
            {!agreed && (
              <UiText kind="sub" style={s.agree}>{l("新規作成・Google・Apple で続けるには、同意のチェックが必要です。")}</UiText>
            )}
            <Pressable onPress={onToLogin} hitSlop={8} style={{ marginTop: 8, alignSelf: 'center' }}>
              <UiText kind="button" style={s.toLoginLink}>{l("アカウントをお持ちの方はログイン")}</UiText>
            </Pressable>
            </>}
          </View>
        </View>
      </ScrollView>

      {/* 規約の全文（同意チェックのリンクから） */}
      <LegalDocModal kind={doc} onClose={() => setDoc(null)} />

      {/* ドット */}
      {!entryOnly && (
        <View style={s.dots} pointerEvents="none">
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={[s.dot, i === pane && s.dotOn]} />
          ))}
        </View>
      )}
    </View>
  );
};

// ══════════════ 登録後ステップ ══════════════
const PostSteps: React.FC<{ onDone: (info: { name: string; scene: string }) => void }> = ({ onDone }) => {
  const l = useLaunchCopy();
  const [step, setStep] = useState<'name' | 'scene' | 'gift'>('name');
  const [name, setName] = useState('');
  const [scene, setScene] = useState('');

  const fade = useSharedValue(0);
  useEffect(() => {
    fade.value = 0;
    fade.value = withTiming(1, { duration: 500, easing: Easing.out(Easing.ease) });
  }, [step, fade]);
  const fadeStyle = useAnimatedStyle(() => ({ opacity: fade.value }));

  // ギフトの演出
  const breath = useSharedValue(0);
  useEffect(() => {
    if (step !== 'gift') return;
    breath.value = 0;
    breath.value = withDelay(500, withTiming(1, { duration: 1900, easing: Easing.inOut(Easing.ease) }));
  }, [step, breath]);

  const SCENE_OPTS = [
    { key: 'train', label: l("電車の中") },
    { key: 'office', label: l("オフィスの片隅") },
    { key: 'family', label: l("家族の気配") },
    { key: 'other', label: l("その他") },
  ];

  return (
    <Animated.View style={[StyleSheet.absoluteFill, s.postRoot, fadeStyle]}>
      {step === 'name' && (
        <>
          <View style={s.stepHead}>
            <UiText kind="sectionTitle">{l("作品に表示される")}{'\n'}{l("お名前を決めてください。")}</UiText>
            <UiText kind="sub" style={s.stepSub}>{l("プレイリストとカードの裏面に表示されます。")}{'\n'}{l("あとから変更できます。")}</UiText>
          </View>
          <View style={s.stepFoot}>
            <UiTextInput kind="body"
              style={s.nameInput}
              placeholder={l("例: ナオキ")}
              placeholderTextColor={C.sub}
              value={name}
              onChangeText={setName}
              maxLength={20}
            />
            <Pressable style={({ pressed }) => [s.btn, s.btnPri, pressed && s.btnPressed]} onPress={() => setStep('scene')}>
              <UiText kind="button" style={s.btnLabel}>{l("決定")}</UiText>
            </Pressable>
            <Pressable
              style={({ pressed }) => [s.btn, s.btnGhost, { marginTop: 10 }, pressed && s.btnPressed]}
              onPress={() => {
                setName('');
                setStep('scene');
              }}
            >
              <UiText kind="button" style={s.btnGhostLabel}>{l("あとで")}</UiText>
            </Pressable>
          </View>
        </>
      )}

      {step === 'scene' && (
        <>
          <View style={s.stepHead}>
            <UiText kind="sectionTitle">{l("いま、あなたに近い情景は")}{'\n'}{l("どれですか。")}</UiText>
            <UiText kind="sub" style={s.stepSub}>{l("最初にお見せする作品を選ぶために使います。")}{'\n'}{l("あとから変わってもかまいません。")}</UiText>
          </View>
          <View style={s.stepFoot}>
            <View style={{ gap: 10 }}>
              {SCENE_OPTS.map((o) => (
                <Pressable
                  key={o.key}
                  style={({ pressed }) => [s.opt, scene === o.key && s.optOn, pressed && s.btnPressed]}
                  onPress={() => {
                    setScene(o.key);
                    setTimeout(() => setStep('gift'), 380);
                  }}
                >
                  <UiText kind="button">{o.label}</UiText>
                </Pressable>
              ))}
            </View>
          </View>
        </>
      )}

      {step === 'gift' && (
        <View style={s.giftWrap}>
          <View style={s.giftCards}>
            <PlaceholderArt w={112} />
            <PlaceholderArt w={112} />
          </View>
          <UiText kind="body" style={s.giftText}>{l("2枚の作品を、")}{'\n'}{l("マイリストにお納めしました。")}</UiText>
          <Pressable
            style={({ pressed }) => [s.btn, s.btnPri, { width: 196, marginTop: 36 }, pressed && s.btnPressed]}
            onPress={() => onDone({ name, scene })}
          >
            <UiText kind="button" style={s.btnLabel}>{l("はじめる")}</UiText>
          </Pressable>
        </View>
      )}
    </Animated.View>
  );
};

// ══════════════ ログイン ══════════════
const LoginScreen: React.FC<{ onEnterApp: () => void; onToSignup: () => void }> = ({ onEnterApp, onToSignup }) => {
  const l = useLaunchCopy();
  // ワードマークが端末の時計に重ならないよう、セーフエリア下から始める
  const loginTop = useTopInset(0);
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errField, setErrField] = useState<'mail' | 'pw' | 'both' | null>(null);
  const [resetOpen, setResetOpen] = useState(false);

  const clearErr = () => {
    setError(null);
    setErrField(null);
  };

  const submit = async () => {
    const m = email.trim();
    if (!m || !pw) {
      setError(l("メールアドレスとパスワードをご入力ください。"));
      setErrField('both');
      return;
    }
    if (m.indexOf('@') < 0) {
      setError(l("メールアドレスの形式をご確認ください。"));
      setErrField('mail');
      return;
    }
    setBusy(true);
    clearErr();
    try {
      await signIn(m, pw);
      onEnterApp();
    } catch (e: any) {
      // messages.network / login_mismatch / unknown（確定文言・改変不可）。
      // Firebase の code で分岐し、通信断を「パスワード不一致」と誤表示しない。
      const code = e?.code as string | undefined;
      if (code === 'auth/network-request-failed') {
        setError(l("通信できませんでした。電波の状況をご確認ください。"));
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found' ||
        code === 'auth/invalid-email'
      ) {
        setError(l("メールアドレスまたはパスワードが一致しません。"));
      } else {
        setError(l("処理を完了できませんでした。もう一度お試しください。"));
      }
      setErrField('both');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={[s.loginBody, { paddingTop: loginTop }]} showsVerticalScrollIndicator={false}>
      <View style={{ alignItems: 'center', marginTop: 40, marginBottom: 34 }}>
        <Wordmark width={132} color={C.text} opacity={0.88} />
      </View>

      <View style={s.field}>
        <UiText kind="sub" style={s.fieldLabel}>{l("メールアドレス")}</UiText>
        <UiTextInput kind="body"
          style={[s.input, (errField === 'mail' || errField === 'both') && s.inputErr]}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          value={email}
          onChangeText={(v) => {
            setEmail(v);
            clearErr();
          }}
        />
      </View>
      <View style={s.field}>
        <UiText kind="sub" style={s.fieldLabel}>{l("パスワード")}</UiText>
        <UiTextInput kind="body"
          style={[s.input, (errField === 'pw' || errField === 'both') && s.inputErr]}
          secureTextEntry
          value={pw}
          onChangeText={(v) => {
            setPw(v);
            clearErr();
          }}
        />
      </View>

      <Pressable onPress={() => setResetOpen(true)} hitSlop={8} style={s.forgot}>
        <UiText kind="sub">{l("パスワードをお忘れの方")}</UiText>
      </Pressable>

      {error && <UiText kind="sub" style={s.loginErr}>{error}</UiText>}

      <Pressable style={({ pressed }) => [s.btn, s.btnPri, (pressed || busy) && s.btnPressed]} onPress={submit} disabled={busy}>
        <UiText kind="button" style={s.btnLabel}>{busy ? l("処理中…") : l("ログイン")}</UiText>
      </Pressable>

      <View style={s.orline}>
        <View style={s.orRule} />
        <UiText kind="sub">{l("または")}</UiText>
        <View style={s.orRule} />
      </View>

      <SocialButtons
        googleLabel={l("Google でログイン")}
        busy={busy}
        setBusy={setBusy}
        setError={setError}
        onAuthenticated={onEnterApp}
      />

      <UiText kind="sub" style={s.tosignup}>{l("アカウントをお持ちでない方は")}{'\n'}
        <Text style={s.tosignupLink} onPress={onToSignup}>{l("新規登録")}</Text>
      </UiText>

      {/* パスワード再設定 */}
      <ResetModal visible={resetOpen} initialMail={email} onClose={() => setResetOpen(false)} />
    </ScrollView>
  );
};

const ResetModal: React.FC<{ visible: boolean; initialMail: string; onClose: () => void }> = ({
  visible,
  initialMail,
  onClose,
}) => {
  const l = useLaunchCopy();
  const [mail, setMail] = useState(initialMail);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (visible) {
      setMail(initialMail);
      setDone(false);
    }
  }, [visible, initialMail]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={s.resetScrim}>
        <View style={s.resetWrap}>
          <UiText kind="sectionTitle" style={s.resetH2}>{l("パスワードを再設定します。")}</UiText>
          <UiText kind="sub" style={s.resetSub}>{l("ご登録のメールアドレスあてに、")}{'\n'}{l("再設定のご案内をお送りします。")}</UiText>
          {done && <UiText kind="sub" style={s.resetDone}>{l("ご案内をお送りしました。")}{'\n'}{l("メールをご確認ください。")}</UiText>}
          <UiTextInput kind="body"
            style={s.nameInput}
            placeholder={l("メールアドレス")}
            placeholderTextColor={C.sub}
            keyboardType="email-address"
            autoCapitalize="none"
            value={mail}
            onChangeText={setMail}
          />
          <Pressable style={({ pressed }) => [s.btn, s.btnPri, pressed && s.btnPressed]} onPress={() => setDone(true)}>
            <UiText kind="button" style={s.btnLabel}>{l("送信する")}</UiText>
          </Pressable>
          <Pressable style={({ pressed }) => [s.btn, s.btnGhost, { marginTop: 10 }, pressed && s.btnPressed]} onPress={onClose}>
            <UiText kind="button" style={s.btnGhostLabel}>{l("戻る")}</UiText>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
};

// ══════════════ スタイル ══════════════
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  center: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },

  // ボタン共通
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8, // アイコンとラベルの間隔（Google / Apple 共通）
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(96,206,224,0.28)',
    backgroundColor: 'rgba(96,206,224,0.08)',
  },
  btnPressed: { opacity: 0.82 },
  btnPri: { borderColor: C.cyan, backgroundColor: 'rgba(96,206,224,0.16)' },
  btnGhost: { borderColor: 'rgba(150,165,210,0.20)', backgroundColor: 'transparent' },
  // 規約に未同意で押せないとき
  btnDisabled: { opacity: 0.38 },
  btnLabel: {},
  btnGhostLabel: { color: C.sub },

  // P0
  pane: { flex: 1, paddingHorizontal: 30, justifyContent: 'flex-end' },
  paneBody: { marginBottom: 118 },
  stageArea: { position: 'absolute', left: 0, right: 0, top: 96, alignItems: 'center' },
  trio: { position: 'absolute', left: 0, right: 0, top: 120, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  trioCard: { marginHorizontal: -12 },
  entry: { marginBottom: 96, gap: 11 },
  entryLead: { marginBottom: 14, textAlign: 'center' },
  agree: { textAlign: 'center', marginTop: 6 },
  agreeLink: { color: C.cyan, textDecorationLine: 'underline' },
  // 規約同意のチェックボックス
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'center', marginBottom: 6, paddingVertical: 4 },
  checkBox: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: 'rgba(96,206,224,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBoxOn: { backgroundColor: C.cyan, borderColor: C.cyan },
  checkText: { flexShrink: 1 },
  toLoginLink: { color: C.cyan },
  errText: { color: C.fuji, textAlign: 'center' },
  dots: { position: 'absolute', left: 0, right: 0, bottom: 38, flexDirection: 'row', justifyContent: 'center', gap: 9 },
  dot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: 'rgba(148,152,190,0.34)' },
  dotOn: { backgroundColor: C.cyan },

  // 登録後
  postRoot: { paddingHorizontal: 30, justifyContent: 'center' },
  stepHead: { marginBottom: 26 },
  stepSub: { marginTop: 10 },
  stepFoot: { paddingTop: 24 },
  nameInput: {
    height: 48,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(96,206,224,0.22)',
    paddingHorizontal: 15,
    marginBottom: 14,
  },
  opt: {
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(150,165,210,0.20)',
    backgroundColor: 'rgba(255,255,255,0.03)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  optOn: { borderColor: C.cyan, backgroundColor: 'rgba(96,206,224,0.13)' },
  giftWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  giftCards: { flexDirection: 'row', gap: 14, marginBottom: 38 },
  giftText: { textAlign: 'center' },

  // ログイン
  loginBody: { paddingHorizontal: 30, paddingBottom: 40, flexGrow: 1 },
  field: { marginBottom: 12 },
  fieldLabel: { marginBottom: 7 },
  input: {
    height: 48,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(96,206,224,0.22)',
    paddingHorizontal: 15,
  },
  inputErr: { borderColor: C.fuji },
  forgot: { alignSelf: 'flex-end', marginTop: 2, marginBottom: 14 },
  loginErr: { color: C.fuji, marginBottom: 13 },
  orline: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 19, marginBottom: 13 },
  orRule: { flex: 1, height: 1, backgroundColor: 'rgba(150,165,210,0.16)' },
  tosignup: { marginTop: 28, textAlign: 'center' },
  tosignupLink: { color: C.cyan, textDecorationLine: 'underline' },

  // reset
  resetScrim: { flex: 1, backgroundColor: 'rgba(7,7,20,0.94)', justifyContent: 'center', paddingHorizontal: 30 },
  resetWrap: { width: '100%' },
  resetH2: { marginBottom: 10 },
  resetSub: { marginBottom: 22 },
  resetDone: { color: C.cyan, marginBottom: 20 },

});

export default LaunchFlow;

export function IntroPreview({ onClose }: { onClose: () => void }) { useHardwareBack(() => onClose()); return <View style={s.root}><P0 preview onSignup={onClose} onEnterApp={onClose} onToLogin={onClose} /></View>; }
