/**
 * TermsConsentDialog.tsx — 利用規約・プライバシーポリシー改定時の再同意ダイアログ（既存ユーザー向け）
 * ------------------------------------------------------------------
 * App.tsx がアプリ本体（phase='app'）の上に重ねる。出す・出さないの判定は
 * lib/termsConsent.ts の useTermsConsentGate（legal_docs の version と
 * users/{uid}.termsConsent を比べる）。
 *
 *   ・閉じるボタン・背景タップ・Android の戻るでは閉じない（同意か、サインアウトのどちらか）
 *   ・「同意しない」→ 利用できない旨とサインアウトを出す
 *   ・全文は LegalDocModal で上に重ねて読める
 *   ・一度も同意の記録が無いユーザー（この機能より前の登録）は「改定しました」ではなく
 *     「ご確認ください」の文言にする
 */

import React, { useState } from 'react';
import { View, Text, Pressable, ScrollView, Modal, StyleSheet, useWindowDimensions } from 'react-native';

import { COLOR } from '../constants/design-tokens';
import { JP_SERIF_FONT } from '../constants/fonts';
import { useLaunchCopy } from '../lib/launchCopy';
import { useI18n } from '../lib/i18n';
import type { TermsConsentGate } from '../lib/termsConsent';
import { LegalDocModal, type LegalDocKind } from './LegalDocModal';

function formatEffective(d: Date, lang: string): string {
  if (lang === 'ja') return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 施行`;
  const month = d.toLocaleString('en-US', { month: 'long' });
  return `Effective ${month} ${d.getDate()}, ${d.getFullYear()}`;
}

type Props = {
  gate: TermsConsentGate;
  /** 「同意しない」を選んだあとのサインアウト */
  onSignOut: () => void;
};

export const TermsConsentDialog: React.FC<Props> = ({ gate, onSignOut }) => {
  const l = useLaunchCopy();
  const { lang } = useI18n();
  const { height } = useWindowDimensions();
  const [declined, setDeclined] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doc, setDoc] = useState<LegalDocKind | null>(null);

  const { required, firstTime } = gate;

  const agree = () => {
    setError(null);
    setDeclined(false);
    // Firestore はローカルへ先に反映するので、判定（＝このダイアログ）はすぐ消える。
    // 書き込みが拒否されたときだけ、ダイアログが戻ってきたうえで理由を出す。
    gate.agree().catch(() => setError(l('同意を記録できませんでした。電波の状況をご確認ください。')));
  };

  return (
    <Modal visible={gate.needsConsent} transparent animationType="fade" statusBarTranslucent onRequestClose={() => {}}>
      <View style={s.backdrop}>
        <View style={[s.card, { maxHeight: height * 0.82 }]} accessibilityViewIsModal>
          <Text style={s.title} accessibilityRole="header">
            {firstTime
              ? l('利用規約とプライバシーポリシーをご確認ください。')
              : l('利用規約とプライバシーポリシーを改定しました。')}
          </Text>
          {!firstTime && required.effectiveAt && (
            <Text style={s.sub}>{formatEffective(required.effectiveAt, lang)}</Text>
          )}

          <ScrollView style={s.body} contentContainerStyle={{ paddingBottom: 4 }} showsVerticalScrollIndicator={false}>
            {firstTime ? (
              <Text style={s.p}>{l('引き続きご利用いただくには、利用規約およびプライバシーポリシーへの同意が必要です。')}</Text>
            ) : required.changes.length > 0 ? (
              <>
                <Text style={s.h3}>{l('改定の要点')}</Text>
                {required.changes.map((c, i) => (
                  <View key={i} style={s.bulletRow}>
                    <Text style={s.bullet}>・</Text>
                    <Text style={[s.p, { flex: 1 }]}>{c}</Text>
                  </View>
                ))}
              </>
            ) : (
              <Text style={s.p}>{l('改定後の内容をご確認のうえ、同意をお願いします。')}</Text>
            )}

            <Text style={s.h3}>{l('全文')}</Text>
            <View style={s.links}>
              <Pressable onPress={() => setDoc('terms')} hitSlop={8} accessibilityRole="link">
                <Text style={s.link}>{l('利用規約（全文）')}</Text>
              </Pressable>
              <Pressable onPress={() => setDoc('privacy')} hitSlop={8} accessibilityRole="link">
                <Text style={s.link}>{l('プライバシーポリシー（全文）')}</Text>
              </Pressable>
            </View>
          </ScrollView>

          {error && <Text style={s.error}>{error}</Text>}

          <View style={s.actions}>
            <Pressable style={({ pressed }) => [s.btn, s.btnPri, pressed && s.pressed]} onPress={agree}>
              <Text style={s.btnLabel}>{l('同意して続ける')}</Text>
            </Pressable>
            {declined ? (
              <>
                <Text style={s.note}>
                  {l('同意いただけない場合、本アプリをご利用いただけません。購入済みの作品は、同意後に引き続きご利用いただけます。')}
                </Text>
                <Pressable style={({ pressed }) => [s.btn, pressed && s.pressed]} onPress={onSignOut}>
                  <Text style={s.btnGhostLabel}>{l('サインアウト')}</Text>
                </Pressable>
              </>
            ) : (
              <Pressable style={({ pressed }) => [s.btn, pressed && s.pressed]} onPress={() => setDeclined(true)}>
                <Text style={s.btnGhostLabel}>{l('同意しない')}</Text>
              </Pressable>
            )}
          </View>
        </View>
      </View>

      <LegalDocModal kind={doc} onClose={() => setDoc(null)} />
    </Modal>
  );
};

const s = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(8,7,20,0.78)',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  card: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: COLOR.border,
    backgroundColor: '#14122B',
    paddingTop: 26,
    paddingHorizontal: 22,
    paddingBottom: 20,
  },
  title: { fontSize: 16, lineHeight: 27, letterSpacing: 1.2, color: COLOR.textPrimary, fontFamily: JP_SERIF_FONT },
  sub: { fontSize: 11.5, color: COLOR.textSecondary, letterSpacing: 0.8, marginTop: 6 },
  body: { marginTop: 14, flexGrow: 0 },
  h3: { fontSize: 10, letterSpacing: 2.4, color: COLOR.textSecondary, marginTop: 10, marginBottom: 7 },
  p: { fontSize: 12.5, lineHeight: 23, color: '#C7CBE6', letterSpacing: 0.5 },
  bulletRow: { flexDirection: 'row', marginBottom: 6 },
  bullet: { fontSize: 12.5, lineHeight: 23, color: COLOR.textSecondary },
  links: { gap: 10, marginBottom: 4 },
  link: { fontSize: 12.5, color: COLOR.auraCyan, textDecorationLine: 'underline', letterSpacing: 0.5 },
  error: { fontSize: 11.5, lineHeight: 18, color: '#C9A8D8', marginTop: 10, textAlign: 'center' },
  actions: { marginTop: 18, gap: 11 },
  // 起動フロー（LaunchFlow の s.btn / s.btnGhost）と同じ形
  btn: {
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(150,165,210,0.20)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  btnPri: { borderColor: COLOR.auraCyan, backgroundColor: 'rgba(96,206,224,0.16)' },
  pressed: { opacity: 0.82 },
  btnLabel: { color: COLOR.textPrimary, fontSize: 13, letterSpacing: 1.3, fontFamily: JP_SERIF_FONT },
  btnGhostLabel: { color: COLOR.textSecondary, fontSize: 13, letterSpacing: 1.3, fontFamily: JP_SERIF_FONT },
  note: { fontSize: 11, lineHeight: 19, color: 'rgba(148,152,190,0.8)', textAlign: 'center', letterSpacing: 0.4 },
});

export default TermsConsentDialog;
