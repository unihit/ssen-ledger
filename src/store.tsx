import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Icon } from './components/Icon'
import { DEFAULT_SETTINGS, mergePredefinedCardRules } from './data/cards'
import {
  DEFAULT_FIXED_EXPENSES,
  DEFAULT_PREV_MONTH_TRANSACTIONS,
  createInitialState,
} from './data/sample'
import { currentMonth } from './lib/date'
import { isSavingsCategory } from './data/categories'
import { findMatchingUnlinkedFixedExpenseCandidate } from './lib/fixedExpenses'
import { SAVINGS_SHEET, withSavingsDefaults } from './lib/savings'
import { useAuth } from './lib/auth'
import {
  clearCloudTransactions,
  deactivateFixedExpenseRemote,
  deleteCardRemote,
  deleteTransactionRemote,
  findActiveFixedExpenseTransaction,
  findMatchingUnlinkedFixedExpenseTransaction,
  getHouseholdInitialized,
  linkFixedExpenseTransactionRemote,
  loadCloudState,
  markHouseholdInitialized,
  replaceCloudState,
  saveCardRemote,
  saveFixedExpenseRemote,
  saveSettingsRemote,
  saveTransactionRemote,
} from './lib/cloud'
import { supabase } from './lib/supabase'
import type {
  AppState,
  Card,
  CardSortMode,
  CategoryId,
  FixedExpense,
  FixedExpenseApplication,
  Settings,
  Transaction,
} from './types'

const STORAGE_KEY = 'ssen-ledger-state-v2'
const FIXED_EXPENSE_STORAGE_KEY = 'ssen-ledger-fixed-expenses-v1'

/** 예전 샘플 데이터에만 쓰던 카드 ID. 로컬 저장소에 남아 있으면 걷어냅니다. */
const RETIRED_CARD_IDS = new Set([
  'ssen-light',
  'ssen-plus',
  'ssen-travel',
  'ssen-check',
])

export type SyncState = 'local' | 'syncing' | 'synced' | 'error'

function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `tx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

interface LocalFixedExpenseData {
  fixedExpenses: FixedExpense[]
  fixedExpenseApplications: FixedExpenseApplication[]
}

function fixedExpenseStorageKey(householdId: string | null): string {
  return householdId
    ? `${FIXED_EXPENSE_STORAGE_KEY}:${householdId}`
    : FIXED_EXPENSE_STORAGE_KEY
}

function loadFixedExpenseData(
  householdId: string | null,
): LocalFixedExpenseData {
  try {
    const raw = localStorage.getItem(fixedExpenseStorageKey(householdId))
    if (!raw) {
      return {
        fixedExpenses: DEFAULT_FIXED_EXPENSES,
        fixedExpenseApplications: [],
      }
    }
    const parsed = JSON.parse(raw) as Partial<LocalFixedExpenseData>
    const fixedExpenses =
      Array.isArray(parsed.fixedExpenses) && parsed.fixedExpenses.length > 0
        ? parsed.fixedExpenses
        : DEFAULT_FIXED_EXPENSES
    return {
      fixedExpenses,
      fixedExpenseApplications: Array.isArray(parsed.fixedExpenseApplications)
        ? parsed.fixedExpenseApplications
        : [],
    }
  } catch {
    return {
      fixedExpenses: DEFAULT_FIXED_EXPENSES,
      fixedExpenseApplications: [],
    }
  }
}

function normalize(state: AppState): AppState {
  const defaultCards = createInitialState().cards
  const cards = Array.isArray(state.cards)
    ? [
        ...state.cards
          .filter((card) => !RETIRED_CARD_IDS.has(card.id))
          .map((card) => mergePredefinedCardRules(card)),
        ...defaultCards.filter(
          (def) => !state.cards.some((existing) => existing.id === def.id),
        ),
      ]
    : defaultCards
  const existingTransactions = Array.isArray(state.transactions)
    ? state.transactions
        .filter(
          (transaction) =>
            !transaction.cardId || !RETIRED_CARD_IDS.has(transaction.cardId),
        )
        .filter((transaction) => transaction.id !== 'sample-prev-kb-nara')
        .map((transaction) =>
          transaction.id === 'sample-prev-mg-plus-s'
            ? {
                ...transaction,
                amount: 1000000,
                memo: '9월 실적 충족 (100만 구간 · 통합한도 6만)',
              }
            : transaction,
        )
    : []

  // 9월 전월 실적이 없는 로컬 환경이면 기본 실적 충족 내역을 보충한다.
  const hasSeptData = existingTransactions.some((tx) =>
    tx.date.startsWith('2026-09'),
  )
  const transactions = hasSeptData
    ? existingTransactions
    : [...existingTransactions, ...DEFAULT_PREV_MONTH_TRANSACTIONS]

  return {
    version: 1,
    cards,
    transactions,
    settings: { ...DEFAULT_SETTINGS, ...state.settings },
  }
}

function loadState(householdId: string | null): AppState {
  const keys = householdId
    ? [`${STORAGE_KEY}:${householdId}`, STORAGE_KEY]
    : [STORAGE_KEY]

  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key)
      if (!raw) continue

      const parsed = JSON.parse(raw) as AppState
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !Array.isArray(parsed.transactions) ||
        !Array.isArray(parsed.cards)
      ) {
        continue
      }

      return normalize(parsed)
    } catch {
      // 다음 저장 키를 확인한다.
    }
  }

  return createInitialState()
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  if (
    error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof (error as { message: unknown }).message === 'string'
  ) {
    return (error as { message: string }).message
  }
  return '동기화 중 문제가 발생했어요.'
}

interface AppContextValue {
  state: AppState
  month: string
  setMonth: (month: string) => void
  cloudEnabled: boolean
  syncState: SyncState
  syncError: string
  fixedExpenses: FixedExpense[]
  fixedExpenseApplications: FixedExpenseApplication[]
  /** 고정지출에 연결되지 않은 활성 거래 (후보 확인용) */
  unlinkedTransactions: Transaction[]
  addTransaction: (input: Omit<Transaction, 'id'>) => void
  updateTransaction: (transaction: Transaction) => void
  deleteTransaction: (id: string) => void
  updateSettings: (patch: Partial<Settings>) => void
  addCard: (card: Card) => void
  updateCard: (card: Card) => void
  deleteCard: (id: string) => void
  toggleCard: (id: string) => void
  toggleFavoriteCard: (id: string) => void
  setCardSortMode: (mode: CardSortMode) => void
  addFixedExpense: (fixedExpense: FixedExpense) => void
  updateFixedExpense: (fixedExpense: FixedExpense) => void
  deleteFixedExpense: (id: string) => void
  linkFixedExpenseTransaction: (
    fixedExpense: FixedExpense,
    transactionId: string,
  ) => Promise<{ ok: boolean; message: string }>
  applyFixedExpense: (
    fixedExpense: FixedExpense,
    input: {
      date: string
      amount?: number
      merchant?: string
      memo?: string
      categoryId?: CategoryId
      cardId?: string | null
      paymentMethod?: string
      excluded?: boolean
      excludeFromSpend?: boolean
      /** 사용자가 고른 기존 거래에 연결해 반영 */
      linkTransactionId?: string
      /** 일치하는 기존 거래가 있어도 강제로 새 거래를 생성 */
      forceCreate?: boolean
    },
  ) => Promise<{ ok: boolean; message: string }>
  resetToInitial: () => void
  clearAll: () => void
  exportJSON: () => string
  importJSON: (raw: string) => { ok: boolean; message: string }
}

const AppContext = createContext<AppContextValue | null>(null)

export function AppProvider({ children }: { children: ReactNode }) {
  const { configured, householdId, signOut } = useAuth()
  const [state, setState] = useState<AppState>(() => loadState(householdId))
  const [month, setMonth] = useState<string>(currentMonth)
  const [cloudLoading, setCloudLoading] = useState(Boolean(configured && householdId))
  const [cloudReady, setCloudReady] = useState(!configured)
  const [bootError, setBootError] = useState('')
  const [syncState, setSyncState] = useState<SyncState>(
    configured ? 'syncing' : 'local',
  )
  const [syncError, setSyncError] = useState('')
  const [fixedExpenses, setFixedExpenses] = useState<FixedExpense[]>(
    () => loadFixedExpenseData(householdId).fixedExpenses,
  )
  const [fixedExpenseApplications, setFixedExpenseApplications] = useState<
    FixedExpenseApplication[]
  >(() => loadFixedExpenseData(householdId).fixedExpenseApplications)
  const [unlinkedTransactions, setUnlinkedTransactions] = useState<Transaction[]>(
    [],
  )
  const stateRef = useRef(state)
  const bulkSyncRef = useRef(false)
  const settingsDirtyRef = useRef(false)
  const settingsVersionRef = useRef(0)

  useEffect(() => {
    stateRef.current = state
  }, [state])

  useEffect(() => {
    try {
      const key = householdId ? `${STORAGE_KEY}:${householdId}` : STORAGE_KEY
      localStorage.setItem(key, JSON.stringify(state))
    } catch {
      // 저장 공간이 없어도 앱은 계속 동작한다.
    }
  }, [state, householdId])

  useEffect(() => {
    const local = loadFixedExpenseData(householdId)
    setFixedExpenses(local.fixedExpenses)
    setFixedExpenseApplications(local.fixedExpenseApplications)
  }, [householdId])

  useEffect(() => {
    try {
      localStorage.setItem(
        fixedExpenseStorageKey(householdId),
        JSON.stringify({ fixedExpenses, fixedExpenseApplications }),
      )
    } catch {
      // 저장 공간이 없어도 앱은 계속 동작한다.
    }
  }, [fixedExpenses, fixedExpenseApplications, householdId])

  useEffect(() => {
    if (!householdId) {
      settingsDirtyRef.current = false
      setCloudLoading(false)
      setCloudReady(!configured)
      setBootError('')
      setSyncState(configured ? 'error' : 'local')
      return
    }

    let cancelled = false
    setCloudLoading(true)
    setCloudReady(false)
    setBootError('')
    setSyncState('syncing')
    setSyncError('')

    void (async () => {
      try {
        const initialized = await getHouseholdInitialized(householdId)
        const cloud = await loadCloudState(householdId)

        if (cancelled) return

        setFixedExpenses(cloud.fixedExpenses)
        setFixedExpenseApplications(cloud.fixedExpenseApplications)
        setUnlinkedTransactions(cloud.unlinkedTransactions)

        if (
          !initialized &&
          cloud.state.cards.length === 0 &&
          !cloud.hasAnyTransaction
        ) {
          const local = loadState(householdId)
          await replaceCloudState(householdId, local)
          if (cancelled) return
          settingsDirtyRef.current = false
          setState(local)
        } else {
          if (!initialized) {
            await markHouseholdInitialized(householdId)
          }
          if (cancelled) return
          settingsDirtyRef.current = false
          setState(cloud.state)
        }

        setCloudLoading(false)
        setCloudReady(true)
        setBootError('')
        setSyncState('synced')
        setSyncError('')
      } catch (error) {
        if (cancelled) return
        const message = errorMessage(error)
        setCloudLoading(false)
        setCloudReady(false)
        setBootError(message)
        setSyncState('error')
        setSyncError(message)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [configured, householdId])

  const push = useCallback(
    (
      operation: () => Promise<void>,
      onError?: () => void,
      options?: { bulk?: boolean; onSuccess?: () => void },
    ) => {
      if (!householdId || !cloudReady) return

      const bulk = options?.bulk ?? false
      if (bulk) bulkSyncRef.current = true

      setSyncState('syncing')
      void operation()
        .then(() => {
          options?.onSuccess?.()
          setSyncState('synced')
          setSyncError('')
        })
        .catch((error) => {
          onError?.()
          setSyncState('error')
          setSyncError(errorMessage(error))
        })
        .finally(() => {
          if (bulk) bulkSyncRef.current = false
        })
    },
    [cloudReady, householdId],
  )

  const refreshFromCloud = useCallback(async () => {
    if (!householdId || !cloudReady) return

    try {
      const next = await loadCloudState(householdId)
      setState((current) =>
        settingsDirtyRef.current
          ? { ...next.state, settings: current.settings }
          : next.state,
      )
      setFixedExpenses(next.fixedExpenses)
      setFixedExpenseApplications(next.fixedExpenseApplications)
      setUnlinkedTransactions(next.unlinkedTransactions)
      setSyncState('synced')
      setSyncError('')
    } catch (error) {
      setSyncState('error')
      setSyncError(errorMessage(error))
    }
  }, [cloudReady, householdId])

  useEffect(() => {
    if (!householdId || !cloudReady || !settingsDirtyRef.current) return

    const version = settingsVersionRef.current
    const timer = window.setTimeout(() => {
      push(
        () => saveSettingsRemote(householdId, state.settings),
        undefined,
        {
          onSuccess: () => {
            if (settingsVersionRef.current === version) {
              settingsDirtyRef.current = false
            }
          },
        },
      )
    }, 600)

    return () => window.clearTimeout(timer)
  }, [cloudReady, householdId, push, state.settings])

  useEffect(() => {
    if (!householdId || !cloudReady) return

    const client = supabase
    if (!client) return

    let timer: number | undefined

    const refresh = () => {
      if (bulkSyncRef.current) return
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (bulkSyncRef.current) return
        void refreshFromCloud()
      }, 250)
    }

    const channel = client
      .channel(`ledger:${householdId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'transactions',
          filter: `household_id=eq.${householdId}`,
        },
        refresh,
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'cards',
          filter: `household_id=eq.${householdId}`,
        },
        refresh,
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'recurring_expenses',
          filter: `household_id=eq.${householdId}`,
        },
        refresh,
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'households',
          filter: `id=eq.${householdId}`,
        },
        refresh,
      )
      .subscribe()

    return () => {
      window.clearTimeout(timer)
      void client.removeChannel(channel)
    }
  }, [cloudReady, householdId, refreshFromCloud])

  const addTransaction = useCallback(
    (input: Omit<Transaction, 'id'>) => {
      const transaction = withSavingsDefaults({ ...input, id: newId() })

      setState((current) => ({
        ...current,
        transactions: [transaction, ...current.transactions],
      }))

      const hid = householdId
      if (!hid) return

      push(
        () => saveTransactionRemote(hid, transaction),
        () => {
          setState((current) => ({
            ...current,
            transactions: current.transactions.filter(
              (item) => item.id !== transaction.id,
            ),
          }))
        },
      )
    },
    [householdId, push],
  )

  const updateTransaction = useCallback(
    (transaction: Transaction) => {
      const nextTransaction = withSavingsDefaults(transaction)
      const previous = stateRef.current.transactions.find(
        (item) => item.id === nextTransaction.id,
      )

      setState((current) => ({
        ...current,
        transactions: current.transactions.map((item) =>
          item.id === nextTransaction.id ? nextTransaction : item,
        ),
      }))

      if (nextTransaction.fixedExpenseId) {
        setFixedExpenseApplications((current) =>
          current.map((application) =>
            application.transactionId === nextTransaction.id
              ? {
                  ...application,
                  date: nextTransaction.date,
                  amount: nextTransaction.amount,
                  month:
                    nextTransaction.fixedExpenseMonth ??
                    nextTransaction.date.slice(0, 7),
                }
              : application,
          ),
        )
      }

      const hid = householdId
      if (!hid) return

      push(
        () => saveTransactionRemote(hid, nextTransaction),
        () => {
          if (!previous) return
          setState((current) => ({
            ...current,
            transactions: current.transactions.map((item) =>
              item.id === previous.id ? previous : item,
            ),
          }))
        },
      )
    },
    [householdId, push],
  )

  const deleteTransaction = useCallback(
    (id: string) => {
      const index = stateRef.current.transactions.findIndex((item) => item.id === id)
      const previous = index >= 0 ? stateRef.current.transactions[index] : undefined

      setState((current) => ({
        ...current,
        transactions: current.transactions.filter((item) => item.id !== id),
      }))
      setFixedExpenseApplications((current) =>
        current.filter(
          (application) =>
            application.transactionId !== id &&
            (!previous?.fixedExpenseId ||
              application.fixedExpenseId !== previous.fixedExpenseId ||
              application.month !== previous.date.slice(0, 7)),
        ),
      )

      const hid = householdId
      if (!hid) return

      push(
        () => deleteTransactionRemote(hid, id),
        () => {
          if (!previous) return
          setState((current) => {
            const transactions = [...current.transactions]
            transactions.splice(Math.min(index, transactions.length), 0, previous)
            return { ...current, transactions }
          })
        },
      )
    },
    [householdId, push],
  )

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    settingsVersionRef.current += 1
    settingsDirtyRef.current = true
    setState((current) => ({
      ...current,
      settings: { ...current.settings, ...patch },
    }))
  }, [])

  const addCard = useCallback(
    (card: Card) => {
      setState((current) => ({
        ...current,
        cards: [card, ...current.cards],
      }))

      const hid = householdId
      if (!hid) return

      push(
        () => saveCardRemote(hid, card),
        () => {
          setState((current) => ({
            ...current,
            cards: current.cards.filter((item) => item.id !== card.id),
          }))
        },
      )
    },
    [householdId, push],
  )

  const updateCard = useCallback(
    (card: Card) => {
      const previous = stateRef.current.cards.find((item) => item.id === card.id)

      setState((current) => ({
        ...current,
        cards: current.cards.map((item) => (item.id === card.id ? card : item)),
      }))

      const hid = householdId
      if (!hid) return

      push(
        () => saveCardRemote(hid, card),
        () => {
          if (!previous) return
          setState((current) => ({
            ...current,
            cards: current.cards.map((item) =>
              item.id === previous.id ? previous : item,
            ),
          }))
        },
      )
    },
    [householdId, push],
  )

  const deleteCard = useCallback(
    (id: string) => {
      const index = stateRef.current.cards.findIndex((item) => item.id === id)
      const previous = index >= 0 ? stateRef.current.cards[index] : undefined

      setState((current) => ({
        ...current,
        cards: current.cards.filter((card) => card.id !== id),
      }))

      const hid = householdId
      if (!hid) return

      push(
        () => deleteCardRemote(hid, id),
        () => {
          if (!previous) return
          setState((current) => {
            const cards = [...current.cards]
            cards.splice(Math.min(index, cards.length), 0, previous)
            return { ...current, cards }
          })
        },
      )
    },
    [householdId, push],
  )

  const toggleCard = useCallback(
    (id: string) => {
      const previous = stateRef.current.cards.find((card) => card.id === id)
      if (!previous) return

      const next = { ...previous, active: !previous.active }

      setState((current) => ({
        ...current,
        cards: current.cards.map((card) =>
          card.id === id ? next : card,
        ),
      }))

      const hid = householdId
      if (!hid) return

      push(
        () => saveCardRemote(hid, next),
        () => {
          setState((current) => ({
            ...current,
            cards: current.cards.map((card) =>
              card.id === id ? previous : card,
            ),
          }))
        },
      )
    },
    [householdId, push],
  )

  const toggleFavoriteCard = useCallback(
    (id: string) => {
      const currentFavorites = stateRef.current.settings.favoriteCardIds ?? []
      const nextFavorites = currentFavorites.includes(id)
        ? currentFavorites.filter((favId) => favId !== id)
        : [...currentFavorites, id]
      updateSettings({ favoriteCardIds: nextFavorites })
    },
    [updateSettings],
  )

  const setCardSortMode = useCallback(
    (mode: CardSortMode) => {
      updateSettings({ cardSortMode: mode })
    },
    [updateSettings],
  )

  const addFixedExpense = useCallback(
    (fixedExpense: FixedExpense) => {
      setFixedExpenses((current) => [fixedExpense, ...current])

      const hid = householdId
      if (!hid) return

      push(
        () => saveFixedExpenseRemote(hid, fixedExpense),
        () => {
          setFixedExpenses((current) =>
            current.filter((item) => item.id !== fixedExpense.id),
          )
        },
      )
    },
    [householdId, push],
  )

  const updateFixedExpense = useCallback(
    (fixedExpense: FixedExpense) => {
      const previous = fixedExpenses.find((item) => item.id === fixedExpense.id)

      setFixedExpenses((current) =>
        current.map((item) =>
          item.id === fixedExpense.id ? fixedExpense : item,
        ),
      )

      const hid = householdId
      if (!hid) return

      push(
        () => saveFixedExpenseRemote(hid, fixedExpense),
        () => {
          if (!previous) return
          setFixedExpenses((current) =>
            current.map((item) => (item.id === previous.id ? previous : item)),
          )
        },
      )
    },
    [fixedExpenses, householdId, push],
  )

  const deleteFixedExpense = useCallback(
    (id: string) => {
      const previous = fixedExpenses.find((item) => item.id === id)
      if (!previous) return

      setFixedExpenses((current) =>
        current.map((item) =>
          item.id === id ? { ...item, active: false } : item,
        ),
      )

      const hid = householdId
      if (!hid) return

      push(
        () => deactivateFixedExpenseRemote(hid, id),
        () => {
          setFixedExpenses((current) =>
            current.map((item) => (item.id === id ? previous : item)),
          )
        },
      )
    },
    [fixedExpenses, householdId, push],
  )

  const applyFixedExpense = useCallback(
    async (
      fixedExpense: FixedExpense,
      input: {
        date: string
        amount?: number
        merchant?: string
        memo?: string
        categoryId?: CategoryId
        cardId?: string | null
        paymentMethod?: string
        excluded?: boolean
        excludeFromSpend?: boolean
        linkTransactionId?: string
        forceCreate?: boolean
      },
    ) => {
      const month = input.date.slice(0, 7)
      const hid = householdId

      if (hid && !cloudReady) {
        return {
          ok: false,
          message: '가계부 데이터를 불러오는 중이에요. 잠시 후 다시 시도해 주세요.',
        }
      }

      const existingApplication = fixedExpenseApplications.find(
        (application) =>
          application.fixedExpenseId === fixedExpense.id &&
          application.month === month,
      )
      const existingApplicationTx = existingApplication
        ? state.transactions.find(
            (tx) =>
              tx.id === existingApplication.transactionId ||
              (tx.fixedExpenseId === fixedExpense.id &&
                tx.fixedExpenseMonth === month),
          )
        : undefined
      const isExistingTxCanceled =
        existingApplicationTx !== undefined &&
        (existingApplicationTx.status ?? 'active') === 'canceled'

      if (existingApplication && !isExistingTxCanceled) {
        return {
          ok: false,
          message: '이번 달에는 이미 반영된 고정지출이에요.',
        }
      }

      const amount = Math.round(input.amount ?? fixedExpense.amount)
      if (!Number.isFinite(amount) || amount <= 0) {
        return { ok: false, message: '반영할 금액을 확인해 주세요.' }
      }

      const fixedSavings =
        isSavingsCategory(fixedExpense.categoryId) ||
        fixedExpense.categoryMajor === '투자납입' ||
        fixedExpense.categoryGroup === '투자납입'
      const savings = fixedSavings
      const categoryMajor = savings
        ? SAVINGS_SHEET.categoryMajor
        : fixedExpense.categoryMajor
      const categoryMinor = savings
        ? SAVINGS_SHEET.categoryMinor
        : fixedExpense.categoryMinor
      const categoryGroup = savings
        ? SAVINGS_SHEET.categoryGroup
        : fixedExpense.categoryGroup
      const categoryId = savings ? 'savings' : fixedExpense.categoryId

      // 이미 같은 고정지출 + 같은 월에 연결된 활성 거래가 있으면 중복 생성하지 않고 중단한다.
      if (hid) {
        try {
          const existing = await findActiveFixedExpenseTransaction(
            hid,
            fixedExpense.id,
            month,
          )
          if (existing) {
            await refreshFromCloud()
            return {
              ok: false,
              message: '이번 달에는 이미 반영된 고정지출이에요.',
            }
          }
        } catch (error) {
          return {
            ok: false,
            message: `이미 반영된 거래를 확인하지 못했어요. ${errorMessage(error)}`,
          }
        }
      }

      const targetMerchant = input.merchant?.trim() || fixedExpense.name
      let resolvedLinkId = input.linkTransactionId ?? null
      let matchedCandidate: Transaction | null = null

      if (!resolvedLinkId && !input.forceCreate) {
        if (hid) {
          try {
            matchedCandidate = await findMatchingUnlinkedFixedExpenseTransaction(
              hid,
              fixedExpense,
              month,
              { amount, merchant: targetMerchant },
            )
            resolvedLinkId = matchedCandidate?.id ?? null
          } catch (error) {
            return {
              ok: false,
              message: `연결 가능한 기존 거래를 확인하지 못했어요. ${errorMessage(error)}`,
            }
          }
        } else {
          matchedCandidate =
            findMatchingUnlinkedFixedExpenseCandidate(
              fixedExpense,
              month,
              state.transactions,
              { amount, merchant: targetMerchant },
            ) ?? null
          resolvedLinkId = matchedCandidate?.id ?? null
        }
      }

      // 사용자가 선택했거나 같은 월 가맹점·금액이 일치하는 기존 거래가 있으면 연결만 붙인다.
      if (resolvedLinkId) {
        const candidate =
          matchedCandidate ??
          unlinkedTransactions.find(
            (item) => item.id === resolvedLinkId,
          ) ??
          state.transactions.find(
            (item) => item.id === resolvedLinkId,
          )
        if (!candidate) {
          return {
            ok: false,
            message: '연결할 거래를 찾지 못했어요. 새로고침 후 다시 시도해 주세요.',
          }
        }
        if (candidate.fixedExpenseId) {
          return {
            ok: false,
            message: '이미 다른 고정지출에 연결된 거래예요.',
          }
        }
        if (candidate.date.slice(0, 7) !== month) {
          return {
            ok: false,
            message: '연결할 거래의 날짜가 반영 월과 달라요. 날짜를 확인해 주세요.',
          }
        }

        // 연결은 기존 거래 필드를 그대로 두고 고정지출 연결 정보만 붙인다.
        const linked = {
          ...candidate,
          fixedExpenseId: fixedExpense.id,
          fixedExpenseMonth: month,
        }

        setState((current) => ({
          ...current,
          transactions: current.transactions.some(
            (item) => item.id === linked.id,
          )
            ? current.transactions.map((item) =>
                item.id === linked.id ? linked : item,
              )
            : current.transactions,
        }))

        setFixedExpenseApplications((current) => [
          ...current.filter(
            (application) =>
              !(
                application.fixedExpenseId === fixedExpense.id &&
                application.month === month
              ) && application.transactionId !== linked.id,
          ),
          {
            fixedExpenseId: fixedExpense.id,
            month,
            transactionId: linked.id,
            date: linked.date,
            amount: linked.amount,
          },
        ])
        setUnlinkedTransactions((current) =>
          current.filter((item) => item.id !== linked.id),
        )

        if (!hid) {
          return { ok: true, message: '기존 거래에 연결했어요.' }
        }

        setSyncState('syncing')
        setSyncError('')
        try {
          await linkFixedExpenseTransactionRemote(
            hid,
            linked.id,
            fixedExpense.id,
            month,
          )
          await refreshFromCloud()
          setSyncState('synced')
          setSyncError('')
          return { ok: true, message: '기존 거래에 연결했어요.' }
        } catch (error) {
          const message = errorMessage(error)
          setSyncState('error')
          setSyncError(message)
          await refreshFromCloud()
          return { ok: false, message }
        }
      }

      const transaction = withSavingsDefaults({
        id: newId(),
        date: input.date,
        merchant: targetMerchant,
        amount,
        categoryId,
        cardId: savings
          ? null
          : input.cardId === undefined
            ? fixedExpense.cardId
            : input.cardId,
        memo: input.memo ?? fixedExpense.memo ?? '',
        excluded: savings
          ? true
          : input.excluded ?? (categoryMajor !== '생활비'),
        excludeFromSpend: input.excludeFromSpend,
        categoryMajor,
        categoryMinor,
        categoryGroup,
        correction: 0,
        effectiveAmount: amount,
        paymentMethod: savings
          ? input.paymentMethod ??
            fixedExpense.paymentMethod ??
            '자동이체'
          : input.paymentMethod ??
            fixedExpense.paymentMethod ??
            (fixedExpense.cardId ? '신용카드' : '현금'),
        note: fixedExpense.note,
        status: 'active',
        fixedExpenseId: fixedExpense.id,
        fixedExpenseMonth: month,
      })

      const visible =
        categoryMajor === '생활비' ||
        categoryId === 'savings' ||
        categoryGroup === '집계 제외' ||
        categoryMajor === '대출상환' ||
        categoryGroup === '대출상환' ||
        Boolean(transaction.excludeFromSpend)
      if (visible) {
        setState((current) => {
          const alreadyVisible = current.transactions.some(
            (item) => item.id === transaction.id,
          )
          return {
            ...current,
            transactions: alreadyVisible
              ? current.transactions.map((item) =>
                  item.id === transaction.id ? transaction : item,
                )
              : [transaction, ...current.transactions],
          }
        })
      }

      setFixedExpenseApplications((current) => [
        ...current.filter(
          (application) =>
            !(
              application.fixedExpenseId === fixedExpense.id &&
              application.month === month
            ) && application.transactionId !== transaction.id,
        ),
        {
          fixedExpenseId: fixedExpense.id,
          month,
          transactionId: transaction.id,
          date: transaction.date,
          amount: transaction.amount,
        },
      ])

      if (!hid) {
        return { ok: true, message: '고정지출을 반영했어요.' }
      }

      setSyncState('syncing')
      setSyncError('')
      try {
        await saveTransactionRemote(hid, transaction)
        // 저장 직후 클라우드 상태를 다시 읽어 버튼·목록이 즉시 맞도록 한다.
        await refreshFromCloud()
        setSyncState('synced')
        setSyncError('')
        return {
          ok: true,
          message: '고정지출을 반영했어요.',
        }
      } catch (error) {
        const message = errorMessage(error)
        setSyncState('error')
        setSyncError(message)
        await refreshFromCloud()
        return { ok: false, message }
      }
    },
    [
      cloudReady,
      fixedExpenseApplications,
      householdId,
      refreshFromCloud,
      state.transactions,
      unlinkedTransactions,
    ],
  )

  /** 사용자가 확인한 기존 거래를 고정지출에 연결한다. */
  const linkFixedExpenseTransaction = useCallback(
    async (
      fixedExpense: FixedExpense,
      transactionId: string,
    ): Promise<{ ok: boolean; message: string }> => {
      const hid = householdId
      const candidate =
        unlinkedTransactions.find((item) => item.id === transactionId) ??
        stateRef.current.transactions.find((item) => item.id === transactionId)

      if (!candidate) {
        return { ok: false, message: '연결할 거래를 찾지 못했어요.' }
      }
      if (candidate.fixedExpenseId) {
        return { ok: false, message: '이미 다른 고정지출에 연결된 거래예요.' }
      }
      if (hid && !cloudReady) {
        return {
          ok: false,
          message: '가계부 데이터를 불러오는 중이에요. 잠시 후 다시 시도해 주세요.',
        }
      }

      const month = candidate.date.slice(0, 7)
      // 연결은 기존 거래 필드를 그대로 두고 고정지출 연결 정보만 붙인다.
      const linked = {
        ...candidate,
        fixedExpenseId: fixedExpense.id,
        fixedExpenseMonth: month,
      }

      setState((current) => ({
        ...current,
        transactions: current.transactions.map((item) =>
          item.id === linked.id ? linked : item,
        ),
      }))
      setFixedExpenseApplications((current) => [
        ...current.filter(
          (application) =>
            !(
              application.fixedExpenseId === fixedExpense.id &&
              application.month === month
            ) && application.transactionId !== linked.id,
        ),
        {
          fixedExpenseId: fixedExpense.id,
          month,
          transactionId: linked.id,
          date: linked.date,
          amount: linked.amount,
        },
      ])
      setUnlinkedTransactions((current) =>
        current.filter((item) => item.id !== linked.id),
      )

      if (!hid) {
        return { ok: true, message: '기존 거래에 연결했어요.' }
      }

      setSyncState('syncing')
      setSyncError('')
      try {
        await linkFixedExpenseTransactionRemote(
          hid,
          linked.id,
          fixedExpense.id,
          month,
        )
        await refreshFromCloud()
        setSyncState('synced')
        setSyncError('')
        return { ok: true, message: '기존 거래에 연결했어요.' }
      } catch (error) {
        const message = errorMessage(error)
        setSyncState('error')
        setSyncError(message)
        await refreshFromCloud()
        return { ok: false, message }
      }
    },
    [cloudReady, householdId, refreshFromCloud, unlinkedTransactions],
  )

  const resetToInitial = useCallback(() => {
    const next = createInitialState()
    settingsVersionRef.current += 1
    settingsDirtyRef.current = false
    setState(next)

    const hid = householdId
    if (!hid) return

    push(() => replaceCloudState(hid, next), undefined, { bulk: true })
  }, [householdId, push])

  const clearAll = useCallback(() => {
    const previous = stateRef.current.transactions

    setState((current) => ({
      ...current,
      transactions: [],
    }))

    const hid = householdId
    if (!hid) return

    push(
      () => clearCloudTransactions(hid),
      () => {
        setState((current) => ({ ...current, transactions: previous }))
      },
      { bulk: true },
    )
  }, [householdId, push])

  const exportJSON = useCallback(() => JSON.stringify(state, null, 2), [state])

  const importJSON = useCallback(
    (raw: string) => {
      try {
        const parsed = JSON.parse(raw) as AppState
        if (
          !parsed ||
          !Array.isArray(parsed.transactions) ||
          !Array.isArray(parsed.cards)
        ) {
          return { ok: false, message: '파일 형식이 올바르지 않아요.' }
        }

        const next = normalize(parsed)
        settingsVersionRef.current += 1
        settingsDirtyRef.current = false
        setState(next)

        const hid = householdId
        if (hid) {
          push(() => replaceCloudState(hid, next), undefined, { bulk: true })
        }

        return { ok: true, message: '가계부 데이터를 불러왔어요.' }
      } catch {
        return { ok: false, message: 'JSON을 읽을 수 없어요.' }
      }
    },
    [householdId, push],
  )

  const value = useMemo<AppContextValue>(
    () => ({
      state,
      month,
      setMonth,
      cloudEnabled: Boolean(configured && householdId && cloudReady),
      syncState,
      syncError,
      fixedExpenses,
      fixedExpenseApplications,
      unlinkedTransactions,
      addTransaction,
      updateTransaction,
      deleteTransaction,
      updateSettings,
      addCard,
      updateCard,
      deleteCard,
      toggleCard,
      toggleFavoriteCard,
      setCardSortMode,
      addFixedExpense,
      updateFixedExpense,
      deleteFixedExpense,
      linkFixedExpenseTransaction,
      applyFixedExpense,
      resetToInitial,
      clearAll,
      exportJSON,
      importJSON,
    }),
    [
      state,
      month,
      configured,
      householdId,
      cloudReady,
      syncState,
      syncError,
      fixedExpenses,
      fixedExpenseApplications,
      unlinkedTransactions,
      addTransaction,
      updateTransaction,
      deleteTransaction,
      updateSettings,
      addCard,
      updateCard,
      deleteCard,
      toggleCard,
      toggleFavoriteCard,
      setCardSortMode,
      addFixedExpense,
      updateFixedExpense,
      deleteFixedExpense,
      linkFixedExpenseTransaction,
      applyFixedExpense,
      resetToInitial,
      clearAll,
      exportJSON,
      importJSON,
    ],
  )

  if (configured && bootError) {
    return (
      <div className="auth auth--status">
        <div className="auth__card auth__card--error">
          <div className="auth__brand">
            <span className="brand__mark">쎈</span>
            <div>
              <strong>클라우드 연결 확인</strong>
              <small>가계부 데이터를 불러오지 못했어요</small>
            </div>
          </div>
          <p className="form__error auth__message" role="alert">
            {bootError}
          </p>
          <p className="auth__note auth__note--left">
            <Icon name="check" size={14} />
            네트워크 연결과 Supabase SQL 설정을 확인한 뒤 다시 시도해 주세요.
            온라인 우선 모드에서는 클라우드 데이터를 확인하기 전까지 가계부를
            열지 않습니다.
          </p>
          <div className="auth__actions">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => window.location.reload()}
            >
              다시 시도
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void signOut()}
            >
              로그아웃
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (configured && cloudLoading) {
    return (
      <div className="auth auth--status">
        <div className="auth__status">
          <span className="brand__mark">쎈</span>
          <span className="auth__spinner" aria-hidden="true" />
          <p>가계부를 동기화하는 중...</p>
        </div>
      </div>
    )
  }

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext)
  if (!context) throw new Error('useApp must be used within AppProvider')
  return context
}
