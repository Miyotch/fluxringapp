/**
 * BackgroundLayersScreen.tsx — 設定「背景レイヤー調整」
 * ------------------------------------------------------------------
 * ホーム画面の「星雲（天の川）」「魔法陣（調律陣）」の位置・大きさを、
 * Firestore config/backgroundLayers（lib/backgroundLayers.ts）に保存して
 * 全端末のホーム画面へ反映する運営向けの調整画面。
 *
 * ・基準（offsetX/offsetY=0・scale=1）＝今の位置・大きさ。
 * ・画面内のミニプレビューはドラッグに合わせてその場で動く（ローカルの
 *   未保存値をそのまま描画）。実際のホーム画面（他端末含む）には
 *   「保存する」を押すまで反映されない（ドラッグのたびに書き込むと
 *   Firestoreへの書き込みが増えすぎるため）。
 */

import React, { useState } from 'react';
import {
  View,

  Pressable,
  ScrollView,
  StyleSheet,
  StatusBar,
  useWindowDimensions,
} from 'react-native';
import { BackdropSky } from '../components/BackdropSky';
import { BackdropImage } from '../components/BackdropImage';
import { setBackdropMode, useBackdropMode } from '../lib/backdropMode';
import { setOrbitPreview, useOrbitPreview } from '../lib/homeOrbitPreview';
import { StarSeal } from '../components/StarSeal';
import { LayerSlider } from '../components/LayerSlider';
import { COLOR, SPACE, RADIUS, homeCardWidth } from '../constants/design-tokens';
import { CR, CreditsBackdrop } from '../components/CreditsBackdrop';
import {
  DEFAULT_BACKGROUND_LAYERS,
  useBackgroundLayersConfig,
  saveBackgroundLayersConfig,
  type BackgroundLayersConfig,
  type LayerAdjust,
} from '../lib/backgroundLayers';
import { SubHeader } from './SettingsDetailScreens';
import { UiText } from '../components/text/UiText';

const OFFSET_RANGE = 120; // px。±この範囲でずらせる
const SCALE_MIN = 0.5;
const SCALE_MAX = 1.5;

const pxLabel = (v: number) => `${v >= 0 ? '+' : ''}${Math.round(v)}px`;
const pctLabel = (v: number) => `${Math.round(v * 100)}%`;

type Props = { onBack: () => void };

export const BackgroundLayersScreen: React.FC<Props> = ({ onBack }) => {
  const { width: screenW, height: screenH } = useWindowDimensions();
  const serverCfg = useBackgroundLayersConfig();

  // ローカル編集用の state。サーバ側の値が届いたら1回だけ取り込む
  // （以後はローカル編集を正として、他端末からの変更で上書きしない）。
  const [draft, setDraft] = useState<BackgroundLayersConfig>(serverCfg);
  const [seeded, setSeeded] = useState(false);
  if (!seeded && serverCfg !== DEFAULT_BACKGROUND_LAYERS) {
    // useBackgroundLayersConfig は初回 DEFAULT を経て実データへ更新されるので、
    // 実データが届いた最初のタイミングで一度だけ draft を合わせる
    setSeeded(true);
    setDraft(serverCfg);
  }

  const backdropMode = useBackdropMode();
  const orbit = useOrbitPreview();
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  const setLayer = (key: 'nebula' | 'seal', patch: Partial<LayerAdjust>) => {
    setDraft((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  };

  const handleSave = async () => {
    setSaving(true);
    setSavedAt(null);
    try {
      await saveBackgroundLayersConfig(draft);
      setSavedAt(Date.now());
    } catch {
      // 保存失敗時はローカルの編集内容はそのまま残す（再度「保存する」を押せば再送できる）
    } finally {
      setSaving(false);
    }
  };

  const handleResetToBaseline = () => {
    setDraft(DEFAULT_BACKGROUND_LAYERS);
    setSavedAt(null);
  };

  // ── ミニプレビュー ──
  // 実機のホーム画面と縦横比を合わせるため、実際のウィンドウ寸法を一定比率で縮小する。
  const previewScale = Math.min(0.5, 260 / screenW);
  const previewW = Math.round(screenW * previewScale);
  const previewH = Math.round(screenH * previewScale);
  // ホームの cardWidth/centerY と同じ導出式を使う（homeCardWidth はプレビューの
  // previewH を渡せばそのまま縮小相当の値が出る＝比率がホームと一致する）。
  const previewCardW = homeCardWidth(previewH);
  const previewCenterY = previewH / 2;

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor={CR.deepest} />
      <CreditsBackdrop w={screenW} h={screenH} />
      <SubHeader title="背景レイヤー調整" onBack={onBack} />
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <UiText kind="sub" style={styles.lead}>
          ホームの背景を見比べられます。星雲のゆらぎの設定は、この端末だけに保存されます。
        </UiText>

        {/* 背景の見比べ（この端末だけ。保存ボタンは不要でその場で切り替わる） */}
        <View style={styles.modeRow}>
          {(['video', 'nebula', 'clouds', 'sky'] as const).map((m) => (
            <Pressable
              key={m}
              onPress={() => setBackdropMode(m)}
              style={[styles.modeBtn, backdropMode === m && styles.modeBtnOn]}
              accessibilityRole="button"
              accessibilityState={{ selected: backdropMode === m }}
            >
              <UiText kind="sub" style={[styles.modeLabel, backdropMode === m && styles.modeLabelOn]}>
                {m === 'video' ? '新しい背景' : m === 'nebula' ? '帯の星雲' : m === 'clouds' ? 'これまでの星雲' : '以前の星空'}
              </UiText>
            </Pressable>
          ))}
        </View>
        {backdropMode === 'video' && (
          <UiText kind="sub" style={styles.modeNote}>
            新しい背景は、位置・大きさ・ゆらぎを変えられません（素材に合わせて固定しています）。
          </UiText>
        )}
        {backdropMode === 'image' && (
          <UiText kind="sub" style={styles.modeNote}>
            画像のあいだ、星雲のスライダーは効きません（星の明滅と調律陣はそのままです）。この切り替えはこの端末だけです。
          </UiText>
        )}

        {(backdropMode === 'orbit' || backdropMode === 'nebula' || backdropMode === 'clouds') && <>
          <UiText kind="sectionTitle" style={styles.sectionTitle}>星雲のゆらぎの深さ</UiText>
          <View style={styles.modeRow}>
            {[{ value: .6, label: '控えめ' }, { value: 1, label: '標準' }, { value: 1.4, label: 'はっきり' }].map(option => (
              <Pressable key={option.value} accessibilityRole="button"
                accessibilityState={{ selected: orbit.strength === option.value }}
                onPress={() => setOrbitPreview({ strength: option.value })}
                style={[styles.modeBtn, orbit.strength === option.value && styles.modeBtnOn]}>
                <UiText kind="sub" style={styles.modeLabel}>{option.label}</UiText>
              </Pressable>
            ))}
          </View>
          <Pressable style={styles.primaryBtn} accessibilityRole="switch"
            accessibilityState={{ checked: orbit.moving }}
            onPress={() => setOrbitPreview({ moving: !orbit.moving })}>
            <UiText kind="button">{orbit.moving ? 'ゆらぎ：ON' : 'ゆらぎ：停止'}</UiText>
          </Pressable>
          <UiText kind="sub" style={styles.modeNote}>戻るとHOMEで確認できます。ゆらぎを停止すると星雲の濃淡変化・星の流れが止まります。OSの「アニメーションを無効化」でも静止します。</UiText>
        </>}

        {backdropMode !== 'video' && backdropMode !== 'orbit' && backdropMode !== 'nebula' && backdropMode !== 'clouds' && <>
        {/* ミニプレビュー */}
        <View style={[styles.previewFrame, { width: previewW, height: previewH }]}>
          {backdropMode === 'image' && <BackdropImage width={previewW} height={previewH} />}
          <BackdropSky
            imageBackdrop={backdropMode === 'image'}
            width={previewW}
            height={previewH}
            paused={false}
            nebulaOffsetX={draft.nebula.offsetX * previewScale}
            nebulaOffsetY={draft.nebula.offsetY * previewScale}
            nebulaScale={draft.nebula.scale}
          />
          <StarSeal
            width={previewW}
            height={previewH}
            centerX={previewW / 2 + draft.seal.offsetX * previewScale}
            centerY={previewCenterY + draft.seal.offsetY * previewScale}
            cardWidth={previewCardW * draft.seal.scale}
            paused={false}
          />
        </View>

        {/* 星雲 */}
        <UiText kind="sectionTitle" style={styles.sectionTitle}>星雲（天の川）</UiText>
        <View style={styles.card}>
          <LayerSlider
            label="横位置"
            value={draft.nebula.offsetX}
            min={-OFFSET_RANGE}
            max={OFFSET_RANGE}
            onChange={(v) => setLayer('nebula', { offsetX: v })}
            formatValue={pxLabel}
          />
          <LayerSlider
            label="縦位置"
            value={draft.nebula.offsetY}
            min={-OFFSET_RANGE}
            max={OFFSET_RANGE}
            onChange={(v) => setLayer('nebula', { offsetY: v })}
            formatValue={pxLabel}
          />
          <LayerSlider
            label="大きさ"
            value={draft.nebula.scale}
            min={SCALE_MIN}
            max={SCALE_MAX}
            onChange={(v) => setLayer('nebula', { scale: v })}
            formatValue={pctLabel}
          />
        </View>

        {/* 魔法陣（調律陣） */}
        <UiText kind="sectionTitle" style={styles.sectionTitle}>魔法陣（調律陣）</UiText>
        <View style={styles.card}>
          <LayerSlider
            label="横位置"
            value={draft.seal.offsetX}
            min={-OFFSET_RANGE}
            max={OFFSET_RANGE}
            onChange={(v) => setLayer('seal', { offsetX: v })}
            formatValue={pxLabel}
          />
          <LayerSlider
            label="縦位置"
            value={draft.seal.offsetY}
            min={-OFFSET_RANGE}
            max={OFFSET_RANGE}
            onChange={(v) => setLayer('seal', { offsetY: v })}
            formatValue={pxLabel}
          />
          <LayerSlider
            label="大きさ"
            value={draft.seal.scale}
            min={SCALE_MIN}
            max={SCALE_MAX}
            onChange={(v) => setLayer('seal', { scale: v })}
            formatValue={pctLabel}
          />
        </View>

        {savedAt != null && <UiText kind="sub" style={styles.savedNote}>保存しました。全端末のホーム画面に反映されます。</UiText>}

        <Pressable
          style={({ pressed }) => [styles.primaryBtn, (pressed || saving) && { opacity: 0.7 }]}
          onPress={handleSave}
          disabled={saving}
        >
          <UiText kind="button">{saving ? '保存中…' : '保存する'}</UiText>
        </Pressable>

        <Pressable style={({ pressed }) => [styles.resetBtn, pressed && { opacity: 0.7 }]} onPress={handleResetToBaseline}>
          <UiText kind="button" style={styles.resetLabel}>基準の位置・大きさに戻す</UiText>
        </Pressable>
        </>}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLOR.bg },
  body: { paddingHorizontal: SPACE.lg, paddingBottom: 56, gap: SPACE.md },
  lead: {
    marginTop: 8,
  },
  modeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm, marginTop: SPACE.sm },
  modeBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLOR.border,
    alignItems: 'center',
  },
  modeBtnOn: { borderColor: COLOR.auraCyan, backgroundColor: 'rgba(96,206,224,0.10)' },
  modeLabel: {},
  modeLabelOn: { color: COLOR.textPrimary },
  modeNote: {
  },
  previewFrame: {
    alignSelf: 'center',
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: COLOR.border,
    backgroundColor: '#05040c',
    marginVertical: SPACE.sm,
  },
  sectionTitle: {
    marginTop: SPACE.sm,
  },
  card: {
    borderWidth: 1,
    borderColor: COLOR.border,
    borderRadius: RADIUS.lg,
    padding: SPACE.md,
    gap: SPACE.md,
    backgroundColor: 'rgba(34,36,69,0.30)',
  },
  savedNote: {
    color: COLOR.auraCyan,
    textAlign: 'center',
  },
  primaryBtn: {
    paddingVertical: 15,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLOR.auraCyan,
    backgroundColor: 'rgba(96,206,224,0.08)',
    alignItems: 'center',
    marginTop: SPACE.sm,
  },
  resetBtn: { alignItems: 'center', paddingVertical: 12 },
  resetLabel: { color: COLOR.textSecondary },
});

export default BackgroundLayersScreen;
