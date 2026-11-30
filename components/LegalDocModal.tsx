/**
 * LegalDocModal.tsx — 利用規約・プライバシーポリシーの全文を、いまの画面の上に重ねて開く
 * ------------------------------------------------------------------
 * 新規登録の同意チェック（起動フロー P0）と、改定時の再同意ダイアログから使う。
 * 中身は設定「情報」と同じ DocumentScreen（legal_docs/{kind} を読み、読めなければ同梱の文面）。
 */

import React from 'react';
import { Modal } from 'react-native';
import { DocumentScreen } from '../screens/SettingsDetailScreens';

export type LegalDocKind = 'terms' | 'privacy';

export const LegalDocModal: React.FC<{ kind: LegalDocKind | null; onClose: () => void }> = ({
  kind,
  onClose,
}) => (
  <Modal
    visible={!!kind}
    animationType="slide"
    presentationStyle="fullScreen"
    statusBarTranslucent
    onRequestClose={onClose}
  >
    {kind && <DocumentScreen kind={kind} onBack={onClose} />}
  </Modal>
);

export default LegalDocModal;
