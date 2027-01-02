/**
 * usePurchaseFlow.ts — 購入フローと所有権の結線（App.tsx が1つだけ持つ）
 * ------------------------------------------------------------------
 * 画面（ディスカバー / コレクション / 設定）はこのフックの返り値だけを見る。
 * expo-iap も Firestore も画面からは見えない。
 *
 * ■ 流れ
 *   [¥2,500 タップ / 「購入する」] → start(trackId) → OS 課金シート
 *     → purchaseUpdatedListener → サーバ検証 → 権利付与 → finishTransaction
 *     → 所有集合へ追加 → 成功を購読者へ通知（演出の起点は画面側）
 *
 * ■ 起動時（マウント時）にやること
 *   1. connect()。失敗しても静かに無視する（起動を妨げない）
 *   2. 購入イベントの購読
 *   3. collectPendingPurchases() で未完了トランザクションを引き取る
 *   4. loadStorePrices() で表示価格を取る
 *   5. Firebase Auth のユーザー確定後、Firestore の所有権を購読
 *
 * ■ state に 'pending' を足している理由
 *   デザイナー指示の4状態（idle / busy / failed / cancelled）に対し、
 *   Android の後払い・iOS の Ask to Buy（承認待ち）だけがどれにも当てはまらない。
 *   failed（藤色・「完了できませんでした」）に寄せると、後から承認されて成立する
 *   購入をエラーとして見せることになる。エラーではないので cancelled と同じ
 *   静かな見た目（#9498BE）にし、文言だけ承認待ち用にする。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { User } from 'firebase/auth'

import {
  addPurchaseListeners,
  collectPendingPurchases,
  connect,
  disconnect,
  finalizePurchase,
  loadStorePrices,
  restore as restoreFromStore,
  startPurchase,
  type CollectResult,
  type PurchaseFailReason,
  type PurchaseOutcome,
} from './iap'
import { onUserChanged } from './firebaseAuth'
import {
  clearCachedOwnedIds,
  loadCachedOwnedIds,
  saveCachedOwnedIds,
  subscribeOwnedIds,
} from './ownership'
import { recordMockPurchase } from './purchaseHistory'
import { isIapVerifyConfigured } from '../constants/iapConfig'
import { formatPrice, TRACK_PRICE_JPY } from '../constants/pricing'

/**
 * busy のまま何のイベントも来なかったときに、モーダルを閉じられる状態へ戻すまでの時間(ms)。
 * StoreKit / Billing は課金シートが閉じれば必ずイベントを出すので、これは通常の
 * 経路ではなく安全弁。busy 中はキャンセル行も暗幕タップも無効にしている（課金シート
 * 起動中にモーダルだけ消えるのを防ぐため）ので、この保険が無いと不具合時に
 * ユーザーがモーダルから出られなくなる。
 * 120秒: パスワード入力・生体認証・機種変更直後の再サインインまで含めても、
 * ここまで課金シートに留まる操作は現実的に無いと判断した値。
 * 発火後に本来のイベントが遅れて届いても、成功なら通常どおり所有化される。
 */
const PURCHASE_WATCHDOG_MS = 120000

/**
 * 【一時措置】実IAP（expo-iap／OS課金シート）を通さず、購入操作を
 * 即座に成功扱いにする。実機の課金シート・サンドボックスが無い環境で
 * 購入**後**の挙動（所有化・完了演出・コレクション反映等）を確認するため。
 * 本番のIAP動線を復活させるときは false に戻す（lib/iap.ts 側は無改変）。
 */
// 2026-10-15: 購入検証の窓口（audio-gateway の /v1/iap/verify）が設定されたら、
// 自動で本物の課金に切り替わる。未設定のあいだは従来どおりモック。
const MOCK_PURCHASES = !isIapVerifyConfigured
/** モック購入で「busy」表示を見せる時間(ms)。0だと演出前に一瞬で完了してしまう */
const MOCK_PURCHASE_DELAY_MS = 700

/**
 * 購入済みかの確認を待つ上限(ms)。通信できないときに、ボタンが押せないままにならないための
 * 安全弁。過ぎたあとに購入済みの曲を押しても、ストアが already_owned を返すので二重の課金にはならない。
 */
const OWNERSHIP_CHECK_MAX_MS = 8000
/** ストアの価格の取得を待つ上限(ms)。過ぎたら「取れなかった」として、もう一度試せるようにする */
const PRICE_FETCH_MAX_MS = 15000

/**
 * 表示価格の状態。価格はストアから取れたものだけを見せる（固定の金額で代用しない）。
 *   ready=取れた / loading=確認中 / unavailable=ストアから何も取れない / not_registered=この曲だけ無い
 */
export type PriceState = 'ready' | 'loading' | 'unavailable' | 'not_registered'

/** PurchaseModal の見た目とそのまま対応する状態 */
export type PurchaseUiState = 'idle' | 'busy' | 'failed' | 'cancelled' | 'pending'

export type PurchaseController = {
  state: PurchaseUiState
  /** state === 'failed' のときだけ意味を持つ */
  reason?: PurchaseFailReason
  /** ストアのローカライズ表示価格。未取得なら undefined（固定の金額で代用しない） */
  displayPriceOf: (trackId: string) => string | undefined
  priceStateOf: (trackId: string) => PriceState
  /** 価格を取り直す（購入画面を開いたときに未取得なら呼ぶ） */
  refreshPrices: () => void
  /** 購入済みかの確認が済んだか。false の間は「購入する」を押させない */
  ownershipReady: boolean
  /** ストアから商品が1件も引けていない（未登録／審査未通過／有償アプリ契約未完了） */
  notRegistered: boolean
  /**
   * 購入開始。金額タップと確定ボタンの両方が同じここへ入る。
   * priceJpy は MOCK_PURCHASES 中に purchase_history へ記録する購入時点の価格。
   * 呼び出し側が Track.priceJpy を渡す（未指定なら標準単価にフォールバック）。
   */
  start: (trackId: string, priceJpy?: number) => void
  /** モーダルを閉じるときに呼ぶ（状態を idle へ戻す） */
  dismiss: () => void
  /**
   * 購入成功の購読。演出（PurchaseParticles / PurchaseCardGlow）の起点を
   * 画面側に置くため、フック側では所有集合を更新するだけで演出には関与しない。
   */
  onSuccess: (cb: (trackId: string) => void) => () => void
}

export type PurchaseFlow = {
  controller: PurchaseController
  /** 所有している trackId（Firestore ＋ 表示用キャッシュ ＋ 未検証のローカル付与） */
  ownedIds: Set<string>
  /** 設定 →「購入の復元」から呼ぶ */
  restore: () => Promise<CollectResult>
}

export function usePurchaseFlow(): PurchaseFlow {
  // Firestore が正。ローカルは「検証未設定 or 反映待ち」の表示用。
  const [remoteOwned, setRemoteOwned] = useState<string[]>([])
  const [localOwned, setLocalOwned] = useState<string[]>([])
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [notRegistered, setNotRegistered] = useState(false)
  const [priceLoading, setPriceLoading] = useState(true)
  const priceFetchRef = useRef<Promise<void> | null>(null)
  // 購入済みかの確認: Firestore の所有権と、ストアの未完了の購入の両方が済んだら true
  const [remoteChecked, setRemoteChecked] = useState(false)
  const [storeChecked, setStoreChecked] = useState(MOCK_PURCHASES)
  const [ownershipTimedOut, setOwnershipTimedOut] = useState(false)
  const ownershipReady = (remoteChecked && storeChecked) || ownershipTimedOut
  // start() は再生成したくないので、判定は ref 経由で読む
  const notRegisteredRef = useRef(false)
  notRegisteredRef.current = notRegistered
  const [state, setState] = useState<PurchaseUiState>('idle')
  const [reason, setReason] = useState<PurchaseFailReason | undefined>(undefined)

  const uidRef = useRef<string | null>(null)
  const successSubs = useRef(new Set<(trackId: string) => void>())
  // 多重発火防止。busy 中の start は無視する
  const inFlightRef = useRef(false)
  // いま購入しようとしている trackId。ストアのエラーが productId を持たずに
  // 返ってくることがある（already-owned / pending）ため、その補完に使う。
  const targetTrackIdRef = useRef<string | null>(null)
  // MOCK_PURCHASES 中に Firestore へ記録する価格（purchase_history.priceJpy）。
  // start() の呼び出し元（画面側）が渡した値を、非同期の watchdog 発火まで
  // 保持しておくために ref に置く。
  const targetPriceJpyRef = useRef<number | undefined>(undefined)
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearWatchdog = useCallback(() => {
    if (watchdogRef.current) {
      clearTimeout(watchdogRef.current)
      watchdogRef.current = null
    }
  }, [])

  const ownedIds = useMemo(
    () => new Set<string>([...remoteOwned, ...localOwned]),
    [remoteOwned, localOwned],
  )

  const grantLocally = useCallback((trackId: string) => {
    setLocalOwned((prev) => (prev.includes(trackId) ? prev : [...prev, trackId]))
  }, [])

  const emitSuccess = useCallback((trackId: string) => {
    successSubs.current.forEach((cb) => {
      try { cb(trackId) } catch { /* 購読者側の例外でフローを止めない */ }
    })
  }, [])

  useEffect(() => {
    if (ownershipReady) return
    const timer = setTimeout(() => setOwnershipTimedOut(true), OWNERSHIP_CHECK_MAX_MS)
    return () => clearTimeout(timer)
  }, [ownershipReady])

  // ── 価格の取得（同時に1本だけ。取れなかったときは、すでにある価格を消さない）──
  const refreshPrices = useCallback(() => {
    if (MOCK_PURCHASES || priceFetchRef.current) return priceFetchRef.current ?? Promise.resolve()
    setPriceLoading(true)
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = Promise.race([
      loadStorePrices(),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), PRICE_FETCH_MAX_MS) }),
    ])
      .then((store) => {
        if (store && !store.notRegistered) setPrices(store.byTrackId)
        if (store) setNotRegistered(store.notRegistered)
      })
      .catch(() => { /* 取れなかった扱い（priceStateOf が unavailable を返す） */ })
      .finally(() => {
        if (timer) clearTimeout(timer)
        priceFetchRef.current = null
        setPriceLoading(false)
      })
    priceFetchRef.current = run
    return run
  }, [])

  // ── 購入結果の受け口（リスナ・start 失敗の両方がここへ集まる）──
  const applyOutcome = useCallback(
    (outcome: PurchaseOutcome) => {
      inFlightRef.current = false
      clearWatchdog()
      switch (outcome.kind) {
        case 'success':
          setState('idle')
          setReason(undefined)
          grantLocally(outcome.trackId)
          emitSuccess(outcome.trackId)
          // MOCK_PURCHASES 中は実IAPの検証・権利付与を通らないため、ここで
          // 疑似購入として Firestore に記録する（本番実装時はサーバ側に置き換え、
          // この呼び出しごと削除する。lib/purchaseHistory.ts 冒頭コメント参照）。
          if (MOCK_PURCHASES && uidRef.current) {
            recordMockPurchase({
              uid: uidRef.current,
              trackId: outcome.trackId,
              priceJpy: targetPriceJpyRef.current,
            }).catch(() => {
              // 記録に失敗しても購入体験（ローカル所有化）は既に成立しているため、
              // ここで状態を failed に戻したりはしない。監査ログが1件抜けるだけ。
            })
          }
          break
        case 'cancelled':
          // ユーザー自身が取り消した操作。エラー文言も演出も出さない
          setState('cancelled')
          setReason(undefined)
          break
        case 'already_owned':
          // ストア側にすでに購入がある（再インストール後など、所有権がまだ
          // 復元されていない状態）。ユーザーの体感としては購入操作を完了して
          // 作品が手に入った瞬間なので、成功と同じ扱いにする——所有化し、
          // モーダルを閉じ、完了演出まで出す。
          // あわせて getAvailablePurchases でレシートを引き取り、サーバ検証と
          // finishTransaction まで通しておく（放置すると毎起動リプレイされる）。
          collectPendingPurchases().catch(() => {})
          setState('idle')
          setReason(undefined)
          {
            const owned = outcome.trackId ?? targetTrackIdRef.current
            if (owned) {
              grantLocally(owned)
              emitSuccess(owned)
            }
          }
          break
        case 'pending':
          // 承認待ち。所有化しない。承認されると後日リスナへ届く
          setState('pending')
          setReason(undefined)
          break
        case 'failed':
          setState('failed')
          setReason(outcome.reason)
          break
      }
    },
    [clearWatchdog, emitSuccess, grantLocally],
  )

  // applyOutcome を購読側の依存から切り離す（リスナは1回だけ張る）
  const applyOutcomeRef = useRef(applyOutcome)
  applyOutcomeRef.current = applyOutcome

  // ── 起動時: 接続 → 購読 → 未完了の引き取り → 価格取得 ──
  // MOCK_PURCHASES 中は実IAPに一切触れない（connect/listener/価格取得すべて省略）。
  useEffect(() => {
    if (MOCK_PURCHASES) return
    let alive = true

    const removeListeners = addPurchaseListeners({
      onPurchase: (purchase) => {
        finalizePurchase(purchase)
          .then((outcome) => { if (alive) applyOutcomeRef.current(outcome) })
          .catch(() => {
            // 検証に失敗。finishTransaction していないので次回起動で再試行される
            if (alive) applyOutcomeRef.current({ kind: 'failed', reason: 'failed' })
          })
      },
      onError: (outcome) => { if (alive) applyOutcomeRef.current(outcome) },
    })

    ;(async () => {
      // 価格は待たせない。購入済みの確認と並べて取る
      refreshPrices()
      await connect()
      if (!alive) return

      // 前回落ちた／検証が通らなかった購入をここで回収する
      const collected = await collectPendingPurchases()
      if (!alive) return
      collected.trackIds.forEach((id) => grantLocally(id))
    })()
      .catch(() => { /* 課金が使えなくても起動は続ける */ })
      .finally(() => { if (alive) setStoreChecked(true) })

    return () => {
      alive = false
      removeListeners()
      clearWatchdog()
      disconnect().catch(() => {})
    }
  }, [clearWatchdog, grantLocally, refreshPrices])

  // ── Firestore の所有権を購読（ユーザー確定後）──
  useEffect(() => {
    let unsubOwned: (() => void) | null = null

    const unsubAuth = onUserChanged((user: User | null) => {
      unsubOwned?.()
      unsubOwned = null

      const uid = user?.uid ?? null
      const prevUid = uidRef.current
      uidRef.current = uid

      if (!uid) {
        // サインアウト: 所有表示も表示用キャッシュも捨てる（別アカウントに残さない）
        setRemoteOwned([])
        setLocalOwned([])
        if (prevUid) clearCachedOwnedIds(prevUid).catch(() => {})
        setRemoteChecked(true) // 未ログイン＝確かめる所有権が無い
        return
      }
      if (uid !== prevUid) {
        setRemoteChecked(false)
        setOwnershipTimedOut(false)
      }

      // 起動直後のちらつき防止。真正性は無い＝表示専用
      loadCachedOwnedIds(uid).then((ids) => {
        if (uidRef.current !== uid) return
        setLocalOwned((prev) => Array.from(new Set([...prev, ...ids])))
      })

      unsubOwned = subscribeOwnedIds(uid, (ids) => {
        if (uidRef.current !== uid) return
        setRemoteOwned(ids)
        setRemoteChecked(true)
      }, () => {
        if (uidRef.current === uid) setRemoteChecked(true)
      })
    })

    return () => {
      unsubOwned?.()
      unsubAuth()
    }
  }, [])

  // ── 表示用キャッシュの更新（起動直後のちらつき防止専用）──
  // ownedIds（remoteOwned ∪ localOwned）ではなく remoteOwned だけを保存する。
  // localOwned には「検証サーバ未設定（extra.iap.verifyUrl 空）のまま成立した
  // 購入」も含まれ、これは lib/ownership.ts 冒頭のとおり真正性が無い
  // 表示専用の楽観反映でしかない。ここに union を保存すると、サーバ未設定の
  // 状態で一度でも購入操作をした曲が次回起動以降も「所有済み」として
  // 固定されてしまい、「購入する」ボタンが二度と出せなくなる
  // （実際に発生した不具合。サインアウト→サインインでキャッシュを
  // 破棄するまで復活しなかった）。
  useEffect(() => {
    const uid = uidRef.current
    if (!uid) return
    saveCachedOwnedIds(uid, remoteOwned).catch(() => {})
  }, [remoteOwned])

  // ── 画面へ渡す操作 ──
  const start = useCallback(
    (trackId: string, priceJpy?: number) => {
      if (inFlightRef.current) return
      inFlightRef.current = true
      targetTrackIdRef.current = trackId
      targetPriceJpyRef.current = priceJpy
      setState('busy')
      setReason(undefined)

      clearWatchdog()

      if (MOCK_PURCHASES) {
        // 実IAPを介さず、busy を少し見せてから成功扱いにする
        // （購入完了演出・所有化・コレクション反映など「購入後」の確認用）。
        // ストアの商品登録（isPurchasableTrack）は本番IAPを使うときの制約なので、
        // モック中はここで判定しない——Firestore由来の楽曲もまだ商品登録が
        // 無いが、モックの間はストアに一切つながず購入を完了させる。
        watchdogRef.current = setTimeout(() => {
          watchdogRef.current = null
          applyOutcomeRef.current({ kind: 'success', trackId, verified: false })
        }, MOCK_PURCHASE_DELAY_MS)
        return
      }

      watchdogRef.current = setTimeout(() => {
        watchdogRef.current = null
        applyOutcomeRef.current({ kind: 'failed', reason: 'failed' })
      }, PURCHASE_WATCHDOG_MS)

      ;(async () => {
        // 商品が1件も引けていない状態では課金シートは出ない（ストア未登録／
        // 審査未通過／有償アプリ契約未完了／テスター未設定）。ただし起動時の
        // fetchProducts が一時的なネットワーク不調で空だった可能性もあるので、
        // busy 表示のまま一度だけ取り直してから判定する。2回続けて空なら
        // 本当に「まだお求めいただけない」状態。
        if (notRegisteredRef.current) {
          const fresh = await loadStorePrices()
          setPrices(fresh.byTrackId)
          setNotRegistered(fresh.notRegistered)
          if (fresh.notRegistered) {
            applyOutcomeRef.current({ kind: 'failed', reason: 'not_registered' })
            return
          }
        }

        const outcome = await startPurchase(trackId)
        // null = 課金シートの起動に成功。結果はリスナで受ける
        if (outcome) applyOutcomeRef.current(outcome)
      })().catch(() => applyOutcomeRef.current({ kind: 'failed', reason: 'failed' }))
    },
    [clearWatchdog],
  )

  const dismiss = useCallback(() => {
    clearWatchdog()
    inFlightRef.current = false
    setState('idle')
    setReason(undefined)
  }, [clearWatchdog])

  // モック中はストアにつながないので、標準単価をストアの価格の代わりに見せる（本物の課金では使わない）
  const displayPriceOf = useCallback(
    (trackId: string) => (MOCK_PURCHASES ? formatPrice(TRACK_PRICE_JPY) : prices[trackId]),
    [prices],
  )
  const priceStateOf = useCallback(
    (trackId: string): PriceState => {
      if (displayPriceOf(trackId)) return 'ready'
      if (priceLoading) return 'loading'
      return Object.keys(prices).length === 0 ? 'unavailable' : 'not_registered'
    },
    [displayPriceOf, priceLoading, prices],
  )

  const onSuccess = useCallback((cb: (trackId: string) => void) => {
    successSubs.current.add(cb)
    return () => { successSubs.current.delete(cb) }
  }, [])

  const restore = useCallback(async (): Promise<CollectResult> => {
    const result = await restoreFromStore()
    result.trackIds.forEach((id) => grantLocally(id))
    return result
  }, [grantLocally])

  const controller = useMemo<PurchaseController>(
    () => ({ state, reason, displayPriceOf, priceStateOf, refreshPrices, ownershipReady, notRegistered, start, dismiss, onSuccess }),
    [state, reason, displayPriceOf, priceStateOf, refreshPrices, ownershipReady, notRegistered, start, dismiss, onSuccess],
  )

  return { controller, ownedIds, restore }
}
