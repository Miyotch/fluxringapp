/**
 * termsConsent.ts — 利用規約・プライバシーポリシーへの同意（新規登録時の同意／改定時の再同意）
 * ------------------------------------------------------------------
 * 「いま同意が必要な版」は legal_docs/{terms|privacy} の version（整数）。
 * 管理画面で version を上げると、それより古い版にしか同意していないユーザーへ
 * 起動時（アプリを開いたまま上がった場合はその場）に再同意のダイアログを出す。
 *   ・誤字の修正など、再同意が要らない書き換えでは version を上げない
 *   ・published: false のドキュメントはアプリが同梱の文面を出すので、版も同梱の版を使う
 *
 * 改定の要点（ダイアログに出す箇条書き）は任意で、同じドキュメントに置く:
 *   legal_docs/terms.changes   = { ja: string[], en?: string[] }
 *   legal_docs/privacy.changes = { ja: string[], en?: string[] }
 *   legal_docs/{id}.effectiveAt = Timestamp（施行日。ダイアログに「◯年◯月◯日 施行」と出す）
 *
 * 同意の記録（ユーザー本人だけが書ける。firestore.rules.proposed の users/{uid}）:
 *   users/{uid}.termsConsent = { terms: number, privacy: number, agreedAt, source }
 *     … 起動時の判定に使う最新の同意
 *   users/{uid}/consents/{自動ID} = { terms, privacy, agreedAt, source, platform, appVersion, lang }
 *     … 同意の履歴（いつ・どの版に・どこで同意したか）。消さずに積む
 *
 * 判定に必要なもの（必要な版・本人の同意）がまだ読めていない／読めないときは
 * ダイアログを出さない（電波が無いだけで締め出さない）。読めた時点で判定する。
 */

import { useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type DocumentData,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { useAuthUser } from './useAuthUser';
import { useI18n } from './i18n';

export type ConsentVersions = { terms: number; privacy: number };
export type ConsentSource = 'signup' | 'update';

/**
 * 同梱の文面（constants/legalDocs.json）の版。scripts/seed-legal-docs.mjs が
 * 初期投入する version と同じ 1。同梱の文面を差し替えたら一緒に上げる。
 */
export const BUNDLED_CONSENT_VERSIONS: ConsentVersions = { terms: 1, privacy: 1 };

const CONSENT_DOCS = ['terms', 'privacy'] as const;
type ConsentDocId = (typeof CONSENT_DOCS)[number];

const APP_VERSION = Constants.expoConfig?.version ?? '';

// ── legal_docs から「いま必要な版」を読む ─────────────────

type DocInfo = { version: number; effectiveAt: Date | null; changes: Record<string, string[]> };

function parseDocInfo(id: ConsentDocId, data: DocumentData | undefined): DocInfo {
  const bundled = { version: BUNDLED_CONSENT_VERSIONS[id], effectiveAt: null, changes: {} };
  // 無い・非公開のときはアプリが同梱の文面を出すので、版も同梱に合わせる
  if (!data || data.published === false) return bundled;
  const v = data.version;
  const version = typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.floor(v) : bundled.version;
  const at = data.effectiveAt;
  const effectiveAt = at && typeof at.toDate === 'function' ? (at.toDate() as Date) : null;
  const changes: Record<string, string[]> = {};
  if (data.changes && typeof data.changes === 'object') {
    for (const [lang, list] of Object.entries(data.changes as Record<string, unknown>)) {
      if (Array.isArray(list)) {
        const items = list.filter((x): x is string => typeof x === 'string' && x.trim() !== '');
        if (items.length) changes[lang] = items;
      }
    }
  }
  return { version, effectiveAt, changes };
}

export type RequiredConsent = {
  versions: ConsentVersions;
  /** 施行日（terms / privacy のうち遅いほう）。どちらにも無ければ null */
  effectiveAt: Date | null;
  /** 表示言語の改定の要点（terms → privacy の順。英語が無ければ日本語） */
  changes: string[];
  /** terms・privacy の両方を一度は読めた（キャッシュでも可） */
  loaded: boolean;
};

/**
 * いま同意が必要な版。読めるまでは同梱の版を返す（loaded=false）。
 * 新規登録画面のチェックボックスもこの版で記録する。
 */
export function useRequiredConsent(): RequiredConsent {
  const { lang } = useI18n();
  const [infos, setInfos] = useState<Partial<Record<ConsentDocId, DocInfo>>>({});

  useEffect(() => {
    const unsubs = CONSENT_DOCS.map((id) =>
      onSnapshot(
        doc(db, 'legal_docs', id),
        (snap) => setInfos((prev) => ({ ...prev, [id]: parseDocInfo(id, snap.data()) })),
        // 読めない（ルール・通信）ときは同梱の版で判定を進める
        () => setInfos((prev) => ({ ...prev, [id]: parseDocInfo(id, undefined) })),
      ),
    );
    return () => unsubs.forEach((u) => u());
  }, []);

  return useMemo(() => {
    const terms = infos.terms ?? parseDocInfo('terms', undefined);
    const privacy = infos.privacy ?? parseDocInfo('privacy', undefined);
    const dates = [terms.effectiveAt, privacy.effectiveAt].filter((d): d is Date => !!d);
    const pick = (c: Record<string, string[]>) => (lang !== 'ja' ? c[lang] : undefined) ?? c.ja ?? [];
    return {
      versions: { terms: terms.version, privacy: privacy.version },
      effectiveAt: dates.length ? new Date(Math.max(...dates.map((d) => d.getTime()))) : null,
      changes: [...pick(terms.changes), ...pick(privacy.changes)],
      loaded: !!infos.terms && !!infos.privacy,
    };
  }, [infos, lang]);
}

// ── 本人の同意を読む ─────────────────────────────

/** undefined = まだ読めていない / null = 同意の記録が無い */
type UserConsent = ConsentVersions | null | undefined;

function parseUserConsent(data: DocumentData | undefined): ConsentVersions | null {
  const c = data?.termsConsent;
  if (!c || typeof c !== 'object') return null;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return { terms: n(c.terms), privacy: n(c.privacy) };
}

function useUserConsent(uid: string | null): UserConsent {
  const [consent, setConsent] = useState<UserConsent>(undefined);
  useEffect(() => {
    setConsent(undefined);
    if (!uid) return;
    // includeMetadataChanges: ログイン直後はキャッシュが空で「ドキュメントが無い」と
    // 返ってくる。それを「同意していない」と取るとダイアログが一瞬出てしまうので、
    // キャッシュ由来の「無い」は読み飛ばし、サーバーの答えを待つ。
    return onSnapshot(
      doc(db, 'users', uid),
      { includeMetadataChanges: true },
      (snap) => {
        if (!snap.exists() && snap.metadata.fromCache) return;
        setConsent(parseUserConsent(snap.data()));
      },
      () => setConsent(undefined), // 読めないときは判定しない（締め出さない）
    );
  }, [uid]);
  return consent;
}

// ── 記録 ────────────────────────────────────

/**
 * いまサインインしているユーザーの同意を記録する。サインインしていなければ何もしない。
 * Firestore はローカルへ先に反映するので、オフラインでも判定（ダイアログ）は即座に消え、
 * 書き込みは通信が戻ったときに届く。
 */
export function recordConsent(
  versions: ConsentVersions,
  source: ConsentSource,
  lang: string,
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return Promise.resolve();
  const agreedAt = serverTimestamp();
  const latest = setDoc(
    doc(db, 'users', uid),
    { termsConsent: { terms: versions.terms, privacy: versions.privacy, agreedAt, source } },
    { merge: true },
  );
  const history = addDoc(collection(db, 'users', uid, 'consents'), {
    terms: versions.terms,
    privacy: versions.privacy,
    agreedAt,
    source,
    platform: Platform.OS,
    appVersion: APP_VERSION,
    lang,
  });
  return Promise.all([latest, history]).then(() => undefined);
}

// ── 起動時の判定 ──────────────────────────────

export type TermsConsentGate = {
  /** 再同意のダイアログを出す */
  needsConsent: boolean;
  /** 過去に一度も同意の記録が無い（この機能より前に登録したユーザー）。文言を変える */
  firstTime: boolean;
  required: RequiredConsent;
  agree: () => Promise<void>;
};

/**
 * サインイン中のユーザーが、いま必要な版に同意しているか。
 * enabled=false（起動フローの最中など）のあいだは常に needsConsent=false。
 */
export function useTermsConsentGate(enabled: boolean): TermsConsentGate {
  const { lang } = useI18n();
  const user = useAuthUser();
  const required = useRequiredConsent();
  const consent = useUserConsent(user?.uid ?? null);

  const needsConsent =
    enabled &&
    !!user &&
    required.loaded &&
    consent !== undefined &&
    (consent === null ||
      consent.terms < required.versions.terms ||
      consent.privacy < required.versions.privacy);

  return {
    needsConsent,
    firstTime: consent === null,
    required,
    agree: () => recordConsent(required.versions, 'update', lang),
  };
}
