import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FixedExpenseEditModal } from '../components/FixedExpenseEditModal'
import { Icon } from '../components/Icon'
import { Badge, EmptyState, Modal } from '../components/ui'
import { BUDGET_CATEGORIES, categoryOf, isSavingsCategory } from '../data/categories'
import { downloadText, transactionsToCSV } from '../lib/backup'
import {
  fixedExpenseDayLabel,
  isSavingsFixedExpense,
} from '../lib/fixedExpenses'
import { currentMonth, shiftMonth } from '../lib/date'
import { isExcludedFromSpend, isLoanRepayment } from '../lib/analytics'
import { won, wonShort } from '../lib/format'
import { useAuth } from '../lib/auth'
import { useApp } from '../store'
import type { CategoryId, FixedExpense } from '../types'

type BudgetFillPreset = 'save' | 'same' | 'buffer'
type FixedExpenseSortMode = 'day' | 'type' | 'amount'

const FIXED_SORT_STORAGE_KEY = 'ssen-ledger-settings-fixed-sort'

const FIXED_SORT_OPTIONS: { id: FixedExpenseSortMode; label: string }[] = [
  { id: 'day', label: '일자순' },
  { id: 'type', label: '종류별' },
  { id: 'amount', label: '금액순' },
]

function readFixedSortPreference(): FixedExpenseSortMode {
  try {
    const saved = localStorage.getItem(FIXED_SORT_STORAGE_KEY)
    if (saved && FIXED_SORT_OPTIONS.some((option) => option.id === saved)) {
      return saved as FixedExpenseSortMode
    }
  } catch {
    // 저장소 접근 불가 시 기본 정렬 사용
  }
  return 'day'
}

function fixedExpenseTypeGroup(fixedExpense: FixedExpense): {
  key: string
  label: string
  order: number
} {
  if (isSavingsFixedExpense(fixedExpense)) {
    return { key: 'savings', label: '저축 (투자납입)', order: 1 }
  }
  if (
    fixedExpense.categoryGroup === '대출상환' ||
    fixedExpense.categoryMajor === '대출상환'
  ) {
    return { key: 'loan', label: '대출상환', order: 2 }
  }
  if (
    fixedExpense.categoryMajor === '생활비' ||
    fixedExpense.categoryGroup === '생활비'
  ) {
    return { key: 'living', label: '생활비', order: 0 }
  }
  return {
    key: 'other',
    label: fixedExpense.categoryMajor || '기타',
    order: 3,
  }
}

function toNumber(value: string): number {
  const parsed = Number(value.replace(/[^\d]/g, ''))
  return Number.isFinite(parsed) ? parsed : 0
}

type FlipMoveOptions = {
  highlightScale?: number
  baseDuration?: number
  highlightExtraDuration?: number
  maxDuration?: number
  distanceFactor?: number
  easing?: string
  liftShadow?: boolean
}

function animateFlipMove<T extends HTMLElement>(
  refs: Map<string, T>,
  prevRects: Map<string, DOMRect>,
  highlightedId: string | null,
  options: FlipMoveOptions = {},
): void {
  if (prevRects.size === 0) return
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

  const {
    highlightScale = 1.02,
    baseDuration = 280,
    highlightExtraDuration = 40,
    maxDuration = 360,
    distanceFactor = 0,
    easing = 'cubic-bezier(0.22, 1, 0.36, 1)',
    liftShadow = false,
  } = options

  for (const [id, el] of refs.entries()) {
    const prev = prevRects.get(id)
    if (!prev) continue

    const next = el.getBoundingClientRect()
    const dx = prev.left - next.left
    const dy = prev.top - next.top

    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
      if (id === highlightedId) {
        el.getAnimations().forEach((anim) => anim.cancel())
        el.animate(
          [
            { transform: 'scale(0.97)' },
            { transform: `scale(${highlightScale})` },
            { transform: 'scale(1)' },
          ],
          { duration: Math.round(baseDuration * 0.8), easing },
        )
      }
      continue
    }

    el.getAnimations().forEach((anim) => anim.cancel())
    const isHighlighted = id === highlightedId
    const distance = Math.hypot(dx, dy)
    const duration = Math.min(
      maxDuration,
      Math.round(
        baseDuration +
          distance * distanceFactor +
          (isHighlighted ? highlightExtraDuration : 0),
      ),
    )
    const keyframes =
      isHighlighted && liftShadow
        ? [
            {
              transform: `translate(${dx}px, ${dy}px) scale(1)`,
              boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
              zIndex: 3,
            },
            {
              transform: `translate(${dx * 0.55}px, ${dy * 0.55}px) scale(${highlightScale})`,
              boxShadow: '0 12px 26px rgba(15, 23, 42, 0.14)',
              zIndex: 3,
              offset: 0.35,
            },
            {
              transform: 'translate(0, 0) scale(1)',
              boxShadow: '0 0 0 rgba(15, 23, 42, 0)',
              zIndex: 3,
            },
          ]
        : isHighlighted
          ? [
              {
                transform: `translate(${dx}px, ${dy}px) scale(${highlightScale})`,
                zIndex: 2,
              },
              { transform: 'translate(0, 0) scale(1)', zIndex: 2 },
            ]
          : [
              { transform: `translate(${dx}px, ${dy}px)` },
              { transform: 'translate(0, 0)' },
            ]
    el.animate(keyframes, { duration, easing })
  }
}

function formatAmount(value: string | number): string {
  const num = typeof value === 'number' ? value : toNumber(value)
  return num > 0 ? num.toLocaleString('ko-KR') : ''
}

export const SettingsPage = memo(function SettingsPage({
  active = true,
}: {
  active?: boolean
} = {}) {
  const {
    state,
    fixedExpenses,
    updateSettings,
    resetToInitial,
    clearAll,
    exportJSON,
    importJSON,
    cloudEnabled,
    syncState,
    syncError,
    toggleFavoriteCard,
    setCardSortMode,
  } = useApp()
  const { configured, user, householdId, signOut } = useAuth()
  const [fixedEditor, setFixedEditor] = useState<{
    fixedExpense?: FixedExpense
  } | null>(null)
  const [income, setIncome] = useState(String(state.settings.monthlyIncome))
  const [budget, setBudget] = useState(String(state.settings.monthlyBudget))
  const [goal, setGoal] = useState(String(state.settings.monthlyGoal))
  const [categoryBudgets, setCategoryBudgets] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {}
    for (const category of BUDGET_CATEGORIES) {
      initial[category.id] = String(state.settings.categoryBudgets[category.id] ?? 0)
    }
    return initial
  })
  const [budgetSortSnapshot, setBudgetSortSnapshot] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {}
    for (const category of BUDGET_CATEGORIES) {
      initial[category.id] = state.settings.categoryBudgets[category.id] ?? 0
    }
    return initial
  })
  const [saved, setSaved] = useState(false)
  const [message, setMessage] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'configured' | 'zero'>('all')
  const [dangerModal, setDangerModal] = useState<'reset' | 'clear' | null>(null)
  const [confirmText, setConfirmText] = useState('')
  const [fixedSort, setFixedSort] = useState<FixedExpenseSortMode>(
    readFixedSortPreference,
  )
  const fileInput = useRef<HTMLInputElement>(null)
  const favCardRefs = useRef(new Map<string, HTMLButtonElement>())
  const prevFavRectsRef = useRef(new Map<string, DOMRect>())
  const lastToggledCardIdRef = useRef<string | null>(null)
  const budgetCardRefs = useRef(new Map<string, HTMLLabelElement>())
  const prevBudgetRectsRef = useRef(new Map<string, DOMRect>())
  const lastEditedBudgetIdRef = useRef<string | null>(null)
  const [exitingBudgetIds, setExitingBudgetIds] = useState<Record<string, true>>({})
  const budgetExitTimersRef = useRef<Map<string, number>>(new Map())
  const budgetSectionRef = useRef<HTMLElement>(null)
  const fixedSectionRef = useRef<HTMLElement>(null)
  const [mobileFabMode, setMobileFabMode] = useState<'save' | 'fixed-add' | null>(
    'save',
  )

  useEffect(() => {
    const timers = budgetExitTimersRef.current
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer)
      }
      timers.clear()
    }
  }, [])

  const clearPendingBudgetExits = () => {
    if (budgetExitTimersRef.current.size === 0) return
    for (const timer of budgetExitTimersRef.current.values()) {
      window.clearTimeout(timer)
    }
    budgetExitTimersRef.current.clear()
    setExitingBudgetIds({})
  }

  useEffect(() => {
    if (!active) return
    let frame = 0
    const measure = () => {
      frame = 0
      const viewTop = 60
      const viewBottom = window.innerHeight - 64
      const calcOverlap = (el: HTMLElement | null) => {
        if (!el) return 0
        const rect = el.getBoundingClientRect()
        return Math.max(
          0,
          Math.min(rect.bottom, viewBottom) - Math.max(rect.top, viewTop),
        )
      }
      const budgetOverlap = calcOverlap(budgetSectionRef.current)
      const fixedOverlap = calcOverlap(fixedSectionRef.current)

      if (fixedOverlap > 0 && fixedOverlap >= budgetOverlap) {
        setMobileFabMode('fixed-add')
      } else if (budgetOverlap > 0) {
        setMobileFabMode('save')
      } else {
        setMobileFabMode(null)
      }
    }

    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure)
    }

    schedule()
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null
    if (observer) {
      if (budgetSectionRef.current) observer.observe(budgetSectionRef.current)
      if (fixedSectionRef.current) observer.observe(fixedSectionRef.current)
    }
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      observer?.disconnect()
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [active])

  const favoriteCardIds = state.settings.favoriteCardIds ?? []
  const sortedFavoriteCards = useMemo(() => {
    const favOrder = new Map(favoriteCardIds.map((id, index) => [id, index]))
    return [...state.cards].sort((a, b) => {
      const aFav = favOrder.get(a.id)
      const bFav = favOrder.get(b.id)
      if (aFav !== undefined && bFav !== undefined) return aFav - bFav
      if (aFav !== undefined) return -1
      if (bFav !== undefined) return 1
      return 0
    })
  }, [state.cards, favoriteCardIds])

  const favOrderKey = sortedFavoriteCards.map((card) => card.id).join(',')

  const handleToggleFavoriteCard = (cardId: string) => {
    const rects = new Map<string, DOMRect>()
    for (const [id, el] of favCardRefs.current.entries()) {
      rects.set(id, el.getBoundingClientRect())
    }
    prevFavRectsRef.current = rects
    lastToggledCardIdRef.current = cardId
    toggleFavoriteCard(cardId)
  }

  useLayoutEffect(() => {
    const prevRects = prevFavRectsRef.current
    if (prevRects.size === 0) return

    const toggledId = lastToggledCardIdRef.current
    prevFavRectsRef.current = new Map()
    lastToggledCardIdRef.current = null
    animateFlipMove(favCardRefs.current, prevRects, toggledId, {
      highlightScale: 1.03,
    })
  }, [favOrderKey])

  useEffect(() => {
    clearPendingBudgetExits()
    setIncome(String(state.settings.monthlyIncome))
    setBudget(String(state.settings.monthlyBudget))
    setGoal(String(state.settings.monthlyGoal))
    const next: Record<string, string> = {}
    const nextSnap: Record<string, number> = {}
    for (const category of BUDGET_CATEGORIES) {
      const amt = state.settings.categoryBudgets[category.id] ?? 0
      next[category.id] = String(amt)
      nextSnap[category.id] = amt
    }
    setCategoryBudgets(next)
    setBudgetSortSnapshot(nextSnap)
  }, [state.settings])

  useEffect(() => {
    if (!saved) return
    const timer = window.setTimeout(() => setSaved(false), 2500)
    return () => window.clearTimeout(timer)
  }, [saved])

  const handleSave = () => {
    const budgets: Record<string, number> = {}
    for (const category of BUDGET_CATEGORIES) {
      budgets[category.id] = toNumber(categoryBudgets[category.id] ?? '0')
    }
    updateSettings({
      monthlyIncome: toNumber(income),
      monthlyBudget: toNumber(budget),
      monthlyGoal: toNumber(goal),
      categoryBudgets: budgets,
    })
    setSaved(true)
  }

  const prevMonthBudgetContext = useMemo(() => {
    const prevMonth = shiftMonth(currentMonth(), -1)
    const curMonth = currentMonth()
    const filterLiving = (targetMonth: string) =>
      state.transactions.filter(
        (t) =>
          t.date.startsWith(targetMonth) &&
          !isSavingsCategory(t.categoryId) &&
          !isExcludedFromSpend(t),
      )

    const prevTxs = filterLiving(prevMonth)
    const useCurrent = prevTxs.length === 0
    const referenceMonth = useCurrent ? curMonth : prevMonth
    const refTxs = useCurrent ? filterLiving(curMonth) : prevTxs

    const prevCategorySpend = new Map<CategoryId, number>()
    let prevTotalSpend = 0
    for (const tx of refTxs) {
      prevCategorySpend.set(
        tx.categoryId,
        (prevCategorySpend.get(tx.categoryId) ?? 0) + tx.amount,
      )
      prevTotalSpend += tx.amount
    }

    const fixedLivingByCategory = new Map<CategoryId, number>()
    for (const f of fixedExpenses) {
      if (!f.active) continue
      if (isSavingsFixedExpense(f) || isLoanRepayment(f)) continue
      if (f.categoryGroup !== '생활비' && f.categoryMajor !== '생활비') continue
      fixedLivingByCategory.set(
        f.categoryId,
        (fixedLivingByCategory.get(f.categoryId) ?? 0) + f.amount,
      )
    }

    return {
      referenceMonth,
      refMonthLabel: `${Number(referenceMonth.slice(5))}월`,
      prevCategorySpend,
      prevTotalSpend,
      fixedLivingByCategory,
    }
  }, [state.transactions, fixedExpenses])

  const captureBudgetRects = (editedId: string | null = null) => {
    const rects = new Map<string, DOMRect>()
    for (const [id, el] of budgetCardRefs.current.entries()) {
      rects.set(id, el.getBoundingClientRect())
    }
    prevBudgetRectsRef.current = rects
    lastEditedBudgetIdRef.current = editedId
  }

  const commitBudgetChange = (categoryId: string, nextVal: number) => {
    const existingTimer = budgetExitTimersRef.current.get(categoryId)
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer)
      budgetExitTimersRef.current.delete(categoryId)
    }

    const prevSnap = budgetSortSnapshot[categoryId] ?? 0
    const willLeaveTab =
      (categoryFilter === 'zero' && prevSnap === 0 && nextVal > 0) ||
      (categoryFilter === 'configured' && prevSnap > 0 && nextVal === 0)
    const prefersReducedMotion = Boolean(
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    )

    if (!willLeaveTab || prefersReducedMotion) {
      setExitingBudgetIds((current) => {
        if (!current[categoryId]) return current
        const next = { ...current }
        delete next[categoryId]
        return next
      })
      captureBudgetRects(categoryId)
      setBudgetSortSnapshot((current) => ({
        ...current,
        [categoryId]: nextVal,
      }))
      return
    }

    setExitingBudgetIds((current) => ({
      ...current,
      [categoryId]: true,
    }))
    const timer = window.setTimeout(() => {
      budgetExitTimersRef.current.delete(categoryId)
      captureBudgetRects(null)
      setExitingBudgetIds((current) => {
        if (!current[categoryId]) return current
        const next = { ...current }
        delete next[categoryId]
        return next
      })
      setBudgetSortSnapshot((current) => ({
        ...current,
        [categoryId]: nextVal,
      }))
    }, 340)
    budgetExitTimersRef.current.set(categoryId, timer)
  }

  const handleCategoryFilterChange = (
    nextFilter: 'all' | 'configured' | 'zero',
  ) => {
    if (budgetExitTimersRef.current.size > 0) {
      clearPendingBudgetExits()
      const syncedSnap: Record<string, number> = {}
      for (const category of BUDGET_CATEGORIES) {
        syncedSnap[category.id] = toNumber(categoryBudgets[category.id] ?? '0')
      }
      setBudgetSortSnapshot(syncedSnap)
    }
    setCategoryFilter(nextFilter)
  }

  const handleFillFromPrevMonth = (preset: BudgetFillPreset) => {
    clearPendingBudgetExits()
    const multiplier = preset === 'save' ? 0.9 : preset === 'buffer' ? 1.1 : 1.0
    const presetLabel =
      preset === 'save'
        ? '-10% 절약'
        : preset === 'buffer'
          ? '+10% 여유'
          : '전월 기준'

    const nextBudgets: Record<string, string> = {}
    let sum = 0
    for (const cat of BUDGET_CATEGORIES) {
      const fixedAmt =
        prevMonthBudgetContext.fixedLivingByCategory.get(cat.id) ?? 0
      const prevAmt = prevMonthBudgetContext.prevCategorySpend.get(cat.id) ?? 0
      const variablePrev = Math.max(0, prevAmt - fixedAmt)
      const raw = fixedAmt + variablePrev * multiplier

      let rounded = 0
      if (raw > 0) {
        if (fixedAmt > 0 && variablePrev === 0) {
          rounded = Math.ceil(raw / 1_000) * 1_000
        } else {
          rounded = Math.max(10_000, Math.round(raw / 10_000) * 10_000)
        }
      }
      nextBudgets[cat.id] = String(rounded)
      sum += rounded
    }

    const recommendedMonthlyBudget =
      sum > 0 ? Math.ceil(sum / 10_000) * 10_000 : 0
    const nextSnap: Record<string, number> = {}
    for (const cat of BUDGET_CATEGORIES) {
      nextSnap[cat.id] = toNumber(nextBudgets[cat.id] ?? '0')
    }
    captureBudgetRects(null)
    setCategoryBudgets(nextBudgets)
    setBudgetSortSnapshot(nextSnap)
    if (recommendedMonthlyBudget > 0) {
      setBudget(String(recommendedMonthlyBudget))
    }
    setMessage(
      `${prevMonthBudgetContext.refMonthLabel} 실지출(${presetLabel} · 고정 생활비 유지) 기준으로 월 지출 예산(${won(recommendedMonthlyBudget)})과 카테고리 예산을 채웠어요. '설정 저장'을 눌러 반영해 주세요.`,
    )
  }

  const handleSyncMonthlyBudgetToCategories = () => {
    if (categoryBudgetsSum <= 0) return
    const rounded = Math.ceil(categoryBudgetsSum / 10_000) * 10_000
    setBudget(String(rounded))
  }

  const handleClearCategoryBudgets = () => {
    clearPendingBudgetExits()
    const cleared: Record<string, string> = {}
    const clearedSnap: Record<string, number> = {}
    for (const cat of BUDGET_CATEGORIES) {
      cleared[cat.id] = '0'
      clearedSnap[cat.id] = 0
    }
    captureBudgetRects(null)
    setCategoryBudgets(cleared)
    setBudgetSortSnapshot(clearedSnap)
  }

  const handleExportJSON = () => {
    const today = new Date().toISOString().slice(0, 10)
    downloadText(`ssen-ledger-${today}.json`, exportJSON(), 'application/json;charset=utf-8')
  }

  const handleExportCSV = () => {
    const today = new Date().toISOString().slice(0, 10)
    downloadText(
      `ssen-ledger-${today}.csv`,
      transactionsToCSV(state.transactions, state.cards),
      'text/csv;charset=utf-8',
      true,
    )
  }

  const handleImport = async (file: File | undefined) => {
    if (!file) return
    const text = await file.text()
    const result = importJSON(text)
    setMessage(result.message)
  }

  const handleFixedSortChange = (next: FixedExpenseSortMode) => {
    setFixedSort(next)
    try {
      localStorage.setItem(FIXED_SORT_STORAGE_KEY, next)
    } catch {
      // 저장소 접근 불가 시 무시
    }
  }

  const activeFixedExpenses = useMemo(
    () => fixedExpenses.filter((fixedExpense) => fixedExpense.active),
    [fixedExpenses],
  )
  const sortedFixedExpenses = useMemo(() => {
    return [...activeFixedExpenses].sort((a, b) => {
      switch (fixedSort) {
        case 'type': {
          const groupA = fixedExpenseTypeGroup(a)
          const groupB = fixedExpenseTypeGroup(b)
          return (
            groupA.order - groupB.order ||
            a.categoryMinor.localeCompare(b.categoryMinor, 'ko') ||
            a.dayOfMonth - b.dayOfMonth ||
            a.name.localeCompare(b.name, 'ko')
          )
        }
        case 'amount':
          return (
            b.amount - a.amount ||
            a.dayOfMonth - b.dayOfMonth ||
            a.name.localeCompare(b.name, 'ko')
          )
        case 'day':
        default:
          return a.dayOfMonth - b.dayOfMonth || a.name.localeCompare(b.name, 'ko')
      }
    })
  }, [activeFixedExpenses, fixedSort])
  const groupedFixedExpenses = useMemo(() => {
    if (fixedSort !== 'type') return []
    const groups = new Map<
      string,
      { key: string; label: string; order: number; items: FixedExpense[]; total: number }
    >()
    for (const item of sortedFixedExpenses) {
      const group = fixedExpenseTypeGroup(item)
      const existing = groups.get(group.key)
      if (existing) {
        existing.items.push(item)
        existing.total += item.amount
      } else {
        groups.set(group.key, {
          ...group,
          items: [item],
          total: item.amount,
        })
      }
    }
    return [...groups.values()].sort((a, b) => a.order - b.order)
  }, [fixedSort, sortedFixedExpenses])
  const fixedLiving = activeFixedExpenses.filter(
    (f) => !isSavingsFixedExpense(f),
  )
  const fixedSavings = activeFixedExpenses.filter(
    (f) => isSavingsFixedExpense(f),
  )
  const fixedLivingTotal = fixedLiving.reduce((sum, f) => sum + f.amount, 0)
  const fixedSavingsTotal = fixedSavings.reduce((sum, f) => sum + f.amount, 0)
  const fixedGrandTotal = fixedLivingTotal + fixedSavingsTotal

  const categoryBudgetsSum = Object.values(categoryBudgets).reduce(
    (sum, val) => sum + toNumber(val),
    0,
  )
  const totalBudget = toNumber(budget)
  const budgetDiff = totalBudget - categoryBudgetsSum
  const recommendedGoal = Math.max(0, toNumber(income) - toNumber(budget))

  const configuredCategoriesCount = BUDGET_CATEGORIES.filter(
    (c) => (budgetSortSnapshot[c.id] ?? 0) > 0,
  ).length
  const zeroCategoriesCount = BUDGET_CATEGORIES.length - configuredCategoriesCount

  const displayedCategories = useMemo(() => {
    const originalIndex = new Map(
      BUDGET_CATEGORIES.map((category, index) => [category.id, index]),
    )
    return BUDGET_CATEGORIES.filter((category) => {
      const snap = budgetSortSnapshot[category.id] ?? 0
      if (categoryFilter === 'configured') return snap > 0
      if (categoryFilter === 'zero') return snap === 0
      return true
    }).sort((a, b) => {
      const snapA = budgetSortSnapshot[a.id] ?? 0
      const snapB = budgetSortSnapshot[b.id] ?? 0
      const aConfigured = snapA > 0
      const bConfigured = snapB > 0
      if (aConfigured !== bConfigured) return aConfigured ? -1 : 1
      if (aConfigured && bConfigured && snapA !== snapB) {
        return snapB - snapA
      }
      const prevA = prevMonthBudgetContext.prevCategorySpend.get(a.id) ?? 0
      const prevB = prevMonthBudgetContext.prevCategorySpend.get(b.id) ?? 0
      if (prevA !== prevB) return prevB - prevA
      return (originalIndex.get(a.id) ?? 0) - (originalIndex.get(b.id) ?? 0)
    })
  }, [
    budgetSortSnapshot,
    categoryFilter,
    prevMonthBudgetContext.prevCategorySpend,
  ])

  const budgetOrderKey = displayedCategories
    .map((category) => category.id)
    .join(',')

  useLayoutEffect(() => {
    const prevRects = prevBudgetRectsRef.current
    if (prevRects.size === 0) return

    const editedId = lastEditedBudgetIdRef.current
    prevBudgetRectsRef.current = new Map()
    lastEditedBudgetIdRef.current = null
    animateFlipMove(budgetCardRefs.current, prevRects, editedId, {
      highlightScale: 1.025,
      baseDuration: 460,
      highlightExtraDuration: 60,
      maxDuration: 680,
      distanceFactor: 0.3,
      easing: 'cubic-bezier(0.22, 0.8, 0.2, 1)',
      liftShadow: true,
    })
  }, [budgetOrderKey])

  const syncLabel = !configured
    ? '로컬 모드'
    : syncState === 'syncing'
      ? '동기화 중'
      : syncState === 'error'
        ? '동기화 오류'
        : '동기화됨'

  const syncTone =
    !configured || syncState === 'local'
      ? 'neutral'
      : syncState === 'error'
        ? 'danger'
        : syncState === 'syncing'
          ? 'warn'
          : 'success'

  const renderFixedExpenseRow = (fixedExpense: FixedExpense) => {
    const category = categoryOf(fixedExpense.categoryId)
    const card = fixedExpense.cardId
      ? state.cards.find((item) => item.id === fixedExpense.cardId)
      : undefined
    return (
      <li className="fixed-settings-row" key={fixedExpense.id}>
        <span
          className="fixed-settings-row__icon"
          style={{ background: `${category.color}18` }}
        >
          {category.emoji}
        </span>
        <div className="fixed-settings-row__main">
          <strong>{fixedExpense.name}</strong>
          <span>
            매월 {fixedExpenseDayLabel(fixedExpense.dayOfMonth)} ·{' '}
            {isSavingsFixedExpense(fixedExpense) ? '저축' : category.label} ·{' '}
            {card?.name ?? fixedExpense.paymentMethod ?? '현금·계좌'}
          </span>
          <small>
            {isSavingsFixedExpense(fixedExpense) ? '저축 · ' : ''}
            {fixedExpense.categoryMajor}-{fixedExpense.categoryMinor}
            {fixedExpense.startMonth
              ? ` · ${fixedExpense.startMonth}부터`
              : ''}
          </small>
        </div>
        <strong className="fixed-settings-row__amount">
          {won(fixedExpense.amount)}
        </strong>
        <button
          type="button"
          className="btn btn--tiny btn--ghost"
          onClick={() => setFixedEditor({ fixedExpense })}
        >
          수정
        </button>
      </li>
    )
  }

  return (
    <div className="page page--settings">
      <header className="page-head">
        <div>
          <p className="page-head__eyebrow">SETTINGS</p>
          <h1>설정</h1>
        </div>
      </header>

      <div className="settings-grid">
        <section ref={budgetSectionRef} className="panel budget-settings">
          <header className="panel__head">
            <div>
              <h2>수입과 예산</h2>
              <p>저축 목표와 카테고리 예산을 조정해요</p>
            </div>
            {saved && <Badge tone="success">저장했어요</Badge>}
          </header>

          <div className="form">
            <div className="field-row">
              <div className="field">
                <label htmlFor="set-income">월 수입 (원)</label>
                <div className="amount-input-group">
                  <div className="amount-input">
                    <input
                      id="set-income"
                      inputMode="numeric"
                      placeholder="0"
                      value={formatAmount(income)}
                      onChange={(event) =>
                        setIncome(event.target.value.replace(/[^\d]/g, '').slice(0, 11))
                      }
                    />
                    <span>원</span>
                  </div>
                  <div className="quick-amount-row">
                    <span className="quick-amount-hint">{won(toNumber(income))}</span>
                    <div className="quick-amount-buttons">
                      <button
                        type="button"
                        className="btn btn--tiny btn--ghost"
                        onClick={() => setIncome(String(toNumber(income) + 100_000))}
                      >
                        +10만
                      </button>
                      <button
                        type="button"
                        className="btn btn--tiny btn--ghost"
                        onClick={() => setIncome(String(toNumber(income) + 500_000))}
                      >
                        +50만
                      </button>
                      <button
                        type="button"
                        className="btn btn--tiny btn--ghost"
                        onClick={() => setIncome('0')}
                      >
                        0원
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="field">
                <label htmlFor="set-budget">월 지출 예산 (원)</label>
                <div className="amount-input-group">
                  <div className="amount-input">
                    <input
                      id="set-budget"
                      inputMode="numeric"
                      placeholder="0"
                      value={formatAmount(budget)}
                      onChange={(event) =>
                        setBudget(event.target.value.replace(/[^\d]/g, '').slice(0, 11))
                      }
                    />
                    <span>원</span>
                  </div>
                  <div className="quick-amount-row">
                    <span className="quick-amount-hint">{won(toNumber(budget))}</span>
                    <div className="quick-amount-buttons">
                      <button
                        type="button"
                        className="btn btn--tiny btn--ghost"
                        onClick={() => setBudget(String(toNumber(budget) + 100_000))}
                      >
                        +10만
                      </button>
                      <button
                        type="button"
                        className="btn btn--tiny btn--ghost"
                        onClick={() => setBudget(String(toNumber(budget) + 500_000))}
                      >
                        +50만
                      </button>
                      <button
                        type="button"
                        className="btn btn--tiny btn--ghost"
                        onClick={() => setBudget('0')}
                      >
                        0원
                      </button>
                      {prevMonthBudgetContext.prevTotalSpend > 0 && (
                        <button
                          type="button"
                          className="btn btn--tiny btn--ghost"
                          onClick={() =>
                            setBudget(
                              String(
                                Math.ceil(
                                  prevMonthBudgetContext.prevTotalSpend / 10_000,
                                ) * 10_000,
                              ),
                            )
                          }
                          title={`${prevMonthBudgetContext.refMonthLabel} 실지출에 맞춰 월 지출 예산 설정`}
                        >
                          전월 맞춤
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                {prevMonthBudgetContext.prevTotalSpend > 0 && (
                  <span className="field__hint">
                    {prevMonthBudgetContext.refMonthLabel} 실지출{' '}
                    <strong>{won(prevMonthBudgetContext.prevTotalSpend)}</strong> 기준
                  </span>
                )}
              </div>
            </div>

            <div className="field">
              <label htmlFor="set-goal">월 저축 목표 (원)</label>
              <div className="amount-input-group">
                <div className="amount-input">
                  <input
                    id="set-goal"
                    inputMode="numeric"
                    placeholder="0"
                    value={formatAmount(goal)}
                    onChange={(event) =>
                      setGoal(event.target.value.replace(/[^\d]/g, '').slice(0, 11))
                    }
                  />
                  <span>원</span>
                </div>
                <div className="quick-amount-row">
                  <span className="quick-amount-hint">{won(toNumber(goal))}</span>
                  <div className="quick-amount-buttons">
                    <button
                      type="button"
                      className="btn btn--tiny btn--ghost"
                      onClick={() => setGoal(String(toNumber(goal) + 100_000))}
                    >
                      +10만
                    </button>
                    <button
                      type="button"
                      className="btn btn--tiny btn--ghost"
                      onClick={() => setGoal(String(toNumber(goal) + 500_000))}
                    >
                      +50만
                    </button>
                    <button
                      type="button"
                      className="btn btn--tiny btn--ghost"
                      onClick={() => setGoal(String(toNumber(goal) + 1_000_000))}
                    >
                      +100만
                    </button>
                    {recommendedGoal > 0 && (
                      <button
                        type="button"
                        className="btn btn--tiny btn--ghost"
                        onClick={() => setGoal(String(recommendedGoal))}
                        title="수입 - 예산 차액으로 설정"
                      >
                        권장액 적용
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <span className="field__hint">
                수입 {won(toNumber(income))} − 지출 예산 {won(toNumber(budget))} ={' '}
                <strong>{won(recommendedGoal)}</strong> 남음
              </span>
            </div>

            <div className="field">
              <label>카테고리별 예산</label>

              <div
                className={`budget-summary-bar budget-summary-bar--${
                  budgetDiff === 0 ? 'good' : budgetDiff > 0 ? 'info' : 'warn'
                }`}
              >
                <div className="budget-summary-bar__header">
                  <div>
                    <strong>카테고리 예산 합계: {won(categoryBudgetsSum)}</strong>
                    <span>
                      {budgetDiff === 0
                        ? '총 지출 예산과 정확히 일치해요'
                        : budgetDiff > 0
                          ? `총 지출 예산(${won(totalBudget)}) 대비 ${won(budgetDiff)} 미배분`
                          : `총 지출 예산(${won(totalBudget)}) 대비 ${won(-budgetDiff)} 초과 편성됨`}
                    </span>
                  </div>
                  <Badge
                    tone={
                      budgetDiff === 0
                        ? 'success'
                        : budgetDiff > 0
                          ? 'neutral'
                          : 'warn'
                    }
                  >
                    {budgetDiff === 0
                      ? '균형'
                      : budgetDiff > 0
                        ? `${wonShort(budgetDiff)} 남음`
                        : `${wonShort(-budgetDiff)} 초과`}
                  </Badge>
                </div>
                <div className="budget-summary-bar__progress-track">
                  <div
                    className="budget-summary-bar__progress-fill"
                    style={{
                      width: `${Math.min(
                        100,
                        totalBudget > 0
                          ? (categoryBudgetsSum / totalBudget) * 100
                          : 0,
                      )}%`,
                    }}
                  />
                </div>
                <div className="budget-summary-bar__actions">
                  <button
                    type="button"
                    className="btn btn--tiny btn--ghost"
                    onClick={() => handleFillFromPrevMonth('save')}
                  >
                    <Icon name="sparkles" size={14} />
                    전월 -10% 절약
                  </button>
                  <button
                    type="button"
                    className="btn btn--tiny btn--ghost"
                    onClick={() => handleFillFromPrevMonth('same')}
                  >
                    전월 기준
                  </button>
                  <button
                    type="button"
                    className="btn btn--tiny btn--ghost"
                    onClick={() => handleFillFromPrevMonth('buffer')}
                  >
                    전월 +10% 여유
                  </button>
                  {categoryBudgetsSum > 0 && budgetDiff !== 0 && (
                    <button
                      type="button"
                      className="btn btn--tiny btn--ghost"
                      onClick={handleSyncMonthlyBudgetToCategories}
                      title="월 지출 예산을 카테고리 예산 합계에 맞춤"
                    >
                      월 예산 맞춤
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn--tiny btn--ghost"
                    onClick={handleClearCategoryBudgets}
                  >
                    예산 비우기
                  </button>
                </div>
              </div>

              <div className="budget-category-filter-bar">
                <div
                  className="budget-category-filters"
                  role="tablist"
                  aria-label="카테고리 예산 보기 필터"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={categoryFilter === 'all'}
                    className={`budget-filter-pill${
                      categoryFilter === 'all' ? ' is-active' : ''
                    }`}
                    onClick={() => handleCategoryFilterChange('all')}
                  >
                    전체 <span className="budget-filter-pill__count">{BUDGET_CATEGORIES.length}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={categoryFilter === 'configured'}
                    className={`budget-filter-pill${
                      categoryFilter === 'configured' ? ' is-active' : ''
                    }`}
                    onClick={() => handleCategoryFilterChange('configured')}
                  >
                    설정됨 <span className="budget-filter-pill__count">{configuredCategoriesCount}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={categoryFilter === 'zero'}
                    className={`budget-filter-pill${
                      categoryFilter === 'zero' ? ' is-active' : ''
                    }`}
                    onClick={() => handleCategoryFilterChange('zero')}
                  >
                    미설정 <span className="budget-filter-pill__count">{zeroCategoriesCount}</span>
                  </button>
                </div>
              </div>

              {displayedCategories.length === 0 ? (
                <div className="budget-inputs__empty">
                  <p>
                    {categoryFilter === 'configured'
                      ? '설정된 카테고리 예산이 없습니다. "전체" 탭에서 예산을 입력해 보세요.'
                      : '모든 카테고리에 예산이 설정되었습니다.'}
                  </p>
                </div>
              ) : (
                <div className="budget-inputs">
                  {displayedCategories.map((category) => {
                    const val = toNumber(categoryBudgets[category.id] ?? '0')
                    const hasBudget = val > 0
                    const prevCatSpend =
                      prevMonthBudgetContext.prevCategorySpend.get(category.id) ?? 0
                    return (
                      <label
                        ref={(el) => {
                          if (el) budgetCardRefs.current.set(category.id, el)
                          else budgetCardRefs.current.delete(category.id)
                        }}
                        className={`budget-input${
                          hasBudget ? ' has-budget' : ' is-zero'
                        }${exitingBudgetIds[category.id] ? ' budget-input--pop-out' : ''}`}
                        key={category.id}
                      >
                        <span className="budget-input__label">
                          <span className="budget-input__emoji" aria-hidden="true">
                            {category.emoji}
                          </span>
                          <span className="budget-input__text">
                            <span className="budget-input__name" title={category.label}>
                              {category.label}
                            </span>
                            {prevCatSpend > 0 && (
                              <small className="budget-input__prev">
                                전월 {wonShort(prevCatSpend)}
                              </small>
                            )}
                          </span>
                        </span>
                        <div className="budget-input__control">
                          <input
                            inputMode="numeric"
                            value={val ? val.toLocaleString('ko-KR') : ''}
                            onChange={(event) =>
                              setCategoryBudgets((current) => ({
                                ...current,
                                [category.id]: event.target.value
                                  .replace(/[^\d]/g, '')
                                  .slice(0, 10),
                              }))
                            }
                            onBlur={() => commitBudgetChange(category.id, val)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.currentTarget.blur()
                              }
                            }}
                            placeholder="0"
                            aria-label={`${category.label} 예산`}
                          />
                          <span className="budget-input__unit">원</span>
                          {hasBudget && (
                            <button
                              type="button"
                              className="budget-input__clear-btn"
                              title={`${category.label} 예산 초기화(0원)`}
                              aria-label={`${category.label} 예산 초기화`}
                              onClick={(event) => {
                                event.preventDefault()
                                event.stopPropagation()
                                setCategoryBudgets((current) => ({
                                  ...current,
                                  [category.id]: '0',
                                }))
                                commitBudgetChange(category.id, 0)
                              }}
                            >
                              ×
                            </button>
                          )}
                        </div>
                      </label>
                    )
                  })}
                </div>
              )}
              <span className="field__hint">
                저축은 카테고리 예산이 아니라 위의 월 저축 목표로 관리해요.
              </span>
            </div>

            <div className="form__actions">
              <button type="button" className="btn btn--primary" onClick={handleSave}>
                <Icon name="check" size={18} />
                설정 저장
              </button>
            </div>
          </div>
        </section>

        <div className="stack settings-stack">
          <section className="panel account-settings">
            <header className="panel__head">
              <div>
                <h2>계정 · 동기화</h2>
                <p>
                  {configured
                    ? user?.email ?? '로그인됨'
                    : 'Supabase 없이 이 브라우저에만 저장 중'}
                </p>
              </div>
              <Badge tone={syncTone}>{syncLabel}</Badge>
            </header>

            {configured && householdId && (
              <div className="household-info-pill">
                <span className="household-info-pill__label">가구</span>
                <strong>우리 집</strong>
                <code>{householdId.slice(0, 8)}…</code>
              </div>
            )}

            {syncError && (
              <p className="form__error settings-sync-error" role="alert">
                {syncError}
              </p>
            )}

            <div className="settings-actions">
              {configured ? (
                <>
                  {syncState === 'error' && (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => window.location.reload()}
                    >
                      다시 연결
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => void signOut()}
                  >
                    로그아웃
                  </button>
                </>
              ) : (
                <p className="panel__note settings-note--tight">
                  클라우드 동기화를 쓰려면 프로젝트의 <code>.env.local</code>에
                  Supabase URL과 anon key를 넣고 서버를 다시 시작해 주세요.
                </p>
              )}
            </div>

            <p className="panel__note">
              {cloudEnabled
                ? '변경 사항은 Supabase에 자동 저장되고, 다른 기기에도 실시간으로 반영돼요.'
                : configured
                  ? '현재는 로컬 데이터로 동작하고 있어요. 동기화 오류를 확인해 주세요.'
                  : '로그인하면 여러 기기에서 같은 가계부를 사용할 수 있어요.'}
            </p>
          </section>

          <section className="panel data-settings">
            <header className="panel__head">
              <div>
                <h2>데이터</h2>
                <p>
                  내역 {state.transactions.length}건 · 카드 {state.cards.length}장
                </p>
              </div>
            </header>
            <div className="data-settings__actions">
              <button type="button" className="btn btn--ghost" onClick={handleExportJSON}>
                JSON 내보내기
              </button>
              <button type="button" className="btn btn--ghost" onClick={handleExportCSV}>
                CSV 내보내기
              </button>
              <button
                type="button"
                className="btn btn--ghost data-settings__import"
                onClick={() => fileInput.current?.click()}
              >
                JSON 가져오기
              </button>
              <input
                ref={fileInput}
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(event) => {
                  void handleImport(event.target.files?.[0])
                  event.target.value = ''
                }}
              />
            </div>
            {message && <p className="settings-message">{message}</p>}
            <p className="panel__note">
              {cloudEnabled
                ? '클라우드에 저장되는 중이에요. JSON 내보내기는 백업용으로 계속 사용할 수 있어요.'
                : '데이터는 이 브라우저(localStorage)에만 저장돼요. 기기를 바꾸면 JSON으로 옮겨주세요.'}
            </p>
          </section>

          <section className="panel danger-settings">
            <header className="panel__head">
              <div>
                <h2>초기화</h2>
                <p>결제·저축 내역을 비우거나 카드·예산을 초기 상태로 되돌릴 수 있어요</p>
              </div>
            </header>
            <div className="settings-actions">
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  setDangerModal('reset')
                  setConfirmText('')
                }}
              >
                초기 상태로 되돌리기
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--danger"
                onClick={() => {
                  setDangerModal('clear')
                  setConfirmText('')
                }}
              >
                결제·저축 내역 전체 삭제
              </button>
            </div>
          </section>

          <section className="panel about about-settings">
            <div className="about__mark">쎈</div>
            <div>
              <h2>
                쎈 가계부 <span className="about__version">v{__APP_VERSION__}</span>
              </h2>
              <p>
                카드 실적과 혜택을 자동 계산하고, 결제 전 가장 쎈 카드를 알려주는 가계부예요.
                {cloudEnabled
                  ? ' 데이터는 Supabase 클라우드와 안전하게 동기화됩니다.'
                  : ' 데이터는 현재 브라우저 안에서만 처리됩니다.'}
              </p>
              <p className="about__note">
                카드 혜택 조건은 시연용 예시값이며 실제 카드사 약관과 다를 수 있습니다. 금융
                거래·결제 기능은 제공하지 않습니다.
              </p>
            </div>
          </section>
        </div>
      </div>

      <section className="panel card-settings">
        <header className="panel__head">
          <div>
            <h2>카드 및 결제 환경설정</h2>
            <p>기본 카드 정렬 기준과 상단 고정할 즐겨찾기 카드를 설정해요</p>
          </div>
        </header>

        <div className="form">
          <div className="field">
            <label>기본 카드 정렬 기준</label>
            <div className="sort-mode-options">
              <button
                type="button"
                className={`sort-mode-btn${(state.settings.cardSortMode ?? 'requirement') === 'requirement' ? ' is-active' : ''}`}
                onClick={() => setCardSortMode('requirement')}
              >
                <Icon name="check" size={16} />
                <div>
                  <strong>실적 채움 우선 (권장)</strong>
                  <span>전월 실적에 도달하지 못한 카드를 상단에 먼저 보여줘요.</span>
                </div>
              </button>
              <button
                type="button"
                className={`sort-mode-btn${state.settings.cardSortMode === 'spend' ? ' is-active' : ''}`}
                onClick={() => setCardSortMode('spend')}
              >
                <Icon name="chart" size={16} />
                <div>
                  <strong>당월 결제 많은 순</strong>
                  <span>이번 달 결제 금액이 많은 카드 순서대로 정렬해요.</span>
                </div>
              </button>
              <button
                type="button"
                className={`sort-mode-btn${state.settings.cardSortMode === 'default' ? ' is-active' : ''}`}
                onClick={() => setCardSortMode('default')}
              >
                <Icon name="card" size={16} />
                <div>
                  <strong>등록 순서대로</strong>
                  <span>카드를 추가한 기본 순서대로 보여줘요.</span>
                </div>
              </button>
            </div>
          </div>

          <div className="field">
            <label>즐겨찾기 카드 (상단 고정)</label>
            <span className="field__hint">
              ⭐ 별표를 누르면 정렬 기준과 상관없이 카드 탭 및 거래 추가 모달에서 최상단에 우선 표시돼요.
            </span>
            <div className="fav-cards-list">
              {sortedFavoriteCards.map((card) => {
                const isFav = favoriteCardIds.includes(card.id)
                return (
                  <button
                    key={card.id}
                    ref={(el) => {
                      if (el) favCardRefs.current.set(card.id, el)
                      else favCardRefs.current.delete(card.id)
                    }}
                    type="button"
                    className={`fav-card-chip${isFav ? ' is-fav' : ''}${card.active ? '' : ' is-hidden'}`}
                    onClick={() => handleToggleFavoriteCard(card.id)}
                    title={isFav ? '즐겨찾기 해제' : '즐겨찾기 고정'}
                  >
                    <span
                      className="fav-card-chip__dot"
                      style={{
                        background: `linear-gradient(135deg, ${card.colorFrom}, ${card.colorTo})`,
                      }}
                    />
                    <span className="fav-card-chip__name">
                      {card.name}
                      {!card.active && ' (숨김)'}
                    </span>
                    <Icon name={isFav ? 'starFilled' : 'star'} size={15} />
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </section>

      <section ref={fixedSectionRef} className="panel fixed-settings">
        <header className="panel__head">
          <div>
            <h2>고정지출·저축 관리</h2>
            <p>
              매월 반영 후보를 만들고, 확인 후 실제 거래로 기록해요. 반영 전에는
              지출·저축에 잡히지 않아요.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--primary fixed-settings__add-btn"
            onClick={() => setFixedEditor({})}
          >
            <Icon name="plus" size={18} />
            고정지출·저축 등록
          </button>
        </header>

        {activeFixedExpenses.length > 0 && (
          <>
            <div className="fixed-summary-bar">
              <div className="fixed-summary-col">
                <span className="fixed-summary-label">활성 항목</span>
                <strong className="fixed-summary-value">{activeFixedExpenses.length}건</strong>
              </div>
              <div className="fixed-summary-col">
                <span className="fixed-summary-label">고정 생활비</span>
                <strong className="fixed-summary-value">{won(fixedLivingTotal)}</strong>
              </div>
              <div className="fixed-summary-col">
                <span className="fixed-summary-label">고정 저축</span>
                <strong className="fixed-summary-value">{won(fixedSavingsTotal)}</strong>
              </div>
              <div className="fixed-summary-col fixed-summary-col--total">
                <span className="fixed-summary-label">월 고정 합계</span>
                <strong className="fixed-summary-value">{won(fixedGrandTotal)}</strong>
              </div>
            </div>
            <div
              className="report-sort-bar"
              role="tablist"
              aria-label="고정지출·저축 정렬"
            >
              {FIXED_SORT_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  role="tab"
                  aria-selected={fixedSort === option.id}
                  className={`report-sort-pill${fixedSort === option.id ? ' is-active' : ''}`}
                  onClick={() => handleFixedSortChange(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </>
        )}

        {activeFixedExpenses.length === 0 ? (
          <EmptyState
            emoji="📌"
            title="등록된 고정지출·저축이 없어요"
            body="월세·보험료·구독·적립식 저축처럼 매월 반복되는 항목을 등록해 보세요."
          />
        ) : fixedSort === 'type' ? (
          <div className="fixed-settings-groups">
            {groupedFixedExpenses.map((group) => (
              <div className="fixed-settings-group" key={group.key}>
                <header className="fixed-settings-group__head">
                  <span className="fixed-settings-group__title">
                    {group.label}
                    <span className="fixed-settings-group__count">
                      {group.items.length}건
                    </span>
                  </span>
                  <strong className="fixed-settings-group__total">
                    {won(group.total)}
                  </strong>
                </header>
                <ul className="fixed-settings-list">
                  {group.items.map(renderFixedExpenseRow)}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <ul className="fixed-settings-list">
            {sortedFixedExpenses.map(renderFixedExpenseRow)}
          </ul>
        )}
      </section>

      {fixedEditor && (
        <FixedExpenseEditModal
          key={fixedEditor.fixedExpense?.id ?? 'new-fixed'}
          fixedExpense={fixedEditor.fixedExpense}
          onClose={() => setFixedEditor(null)}
        />
      )}

      {dangerModal && (
        <Modal
          title={
            dangerModal === 'reset'
              ? '가계부 초기 상태로 되돌리기'
              : '결제·저축 내역 전체 삭제'
          }
          subtitle={
            cloudEnabled
              ? '⚠️ 현재 클라우드 동기화(우리 집)가 활성화되어 있습니다.'
              : '현재 브라우저에 저장된 데이터에 적용됩니다.'
          }
          onClose={() => setDangerModal(null)}
          footer={
            <div className="modal__actions">
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setDangerModal(null)}
              >
                취소
              </button>
              <button
                type="button"
                className="btn btn--danger"
                disabled={
                  confirmText.trim() !==
                  (dangerModal === 'reset' ? '초기화' : '삭제')
                }
                onClick={() => {
                  if (dangerModal === 'reset') {
                    resetToInitial()
                    setMessage('초기 상태로 되돌렸어요.')
                  } else {
                    clearAll()
                    setMessage('결제·저축 내역을 모두 삭제했어요.')
                  }
                  setDangerModal(null)
                }}
              >
                {dangerModal === 'reset' ? '초기 상태로 되돌리기' : '내역 전체 삭제'}
              </button>
            </div>
          }
        >
          <div className="danger-modal-body">
            <p className="danger-modal-desc">
              {dangerModal === 'reset' ? (
                <>
                  지금까지 입력한 <strong>모든 결제·저축 내역, 카드 및 예산 설정</strong>이 초기 샘플 데이터로 덮어씌워집니다.
                  {cloudEnabled && ' 클라우드 데이터베이스에도 즉시 반영되므로 복구할 수 없습니다.'}
                </>
              ) : (
                <>
                  지금까지 기록된 <strong>모든 결제·저축 거래 내역</strong>이 삭제됩니다. (카드 목록과 예산 설정은 유지됩니다)
                  {cloudEnabled && ' 클라우드 데이터베이스에서도 함께 삭제됩니다.'}
                </>
              )}
            </p>
            <div className="field">
              <label htmlFor="confirm-danger-text">
                계속 진행하려면 아래에 <strong>'{dangerModal === 'reset' ? '초기화' : '삭제'}'</strong>를 입력해 주세요.
              </label>
              <input
                id="confirm-danger-text"
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder={dangerModal === 'reset' ? '초기화' : '삭제'}
                autoComplete="off"
              />
            </div>
          </div>
        </Modal>
      )}

      {active &&
        mobileFabMode !== null &&
        createPortal(
          <>
            {mobileFabMode === 'save' && saved && (
              <span className="fab-toast" role="status" aria-live="polite">
                저장했어요
              </span>
            )}
            <button
              type="button"
              className={`fab fab--settings${
                mobileFabMode === 'save' && saved ? ' fab--saved' : ''
              }`}
              onClick={
                mobileFabMode === 'save' ? handleSave : () => setFixedEditor({})
              }
              aria-label={
                mobileFabMode === 'save' ? '설정 저장' : '고정지출·저축 등록'
              }
            >
              <Icon
                key={mobileFabMode}
                name={mobileFabMode === 'save' ? 'check' : 'plus'}
                size={26}
              />
            </button>
          </>,
          document.body,
        )}
    </div>
  )
})
