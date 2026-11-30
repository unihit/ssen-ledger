import { DEFAULT_SETTINGS, mergePredefinedCardRules } from '../data/cards'
import type {
  AppState,
  BenefitRule,
  Card,
  CardKind,
  FixedExpense,
  FixedExpenseApplication,
  PerformanceTier,
  Settings,
  Transaction,
} from '../types'
import { isExcludedFromSpend } from './analytics'
import { daysInMonth } from './date'
import {
  appCategoryForSheet,
  findMatchingUnlinkedFixedExpenseCandidate,
} from './fixedExpenses'
import { withSavingsDefaults } from './savings'
import { requireSupabase } from './supabase'

interface CardRow {
  id: string
  name: string
  issuer: string
  kind: CardKind
  color_from: string
  color_to: string
  min_spend_for_benefits: number
  monthly_total_cap: number
  base_rate: number | string
  base_cap: number
  benefits: unknown
  performance_tiers: unknown
  active: boolean
}

interface TransactionRow {
  id: string
  date: string
  merchant: string
  amount: number
  category_id: Transaction['categoryId']
  card_id: string | null
  memo: string | null
  excluded: boolean | null
  category_major?: string | null
  category_minor?: string | null
  category_group?: string | null
  correction?: number | null
  effective_amount?: number | null
  payment_method?: string | null
  note?: string | null
  status?: 'active' | 'canceled' | null
  source?: string | null
  fixed_expense_id?: string | null
  fixed_expense_month?: string | null
}

interface FixedExpenseRow {
  id: string
  active: boolean
  start_month: string | null
  end_month: string | null
  day_of_month: number
  category_major: string
  category_minor: string
  category_group: string
  category_id: string | null
  amount: number
  merchant: string | null
  memo: string | null
  payment_method: string | null
  note: string | null
  card_id: string | null
}

export interface CloudSnapshot {
  state: AppState
  hasAnyTransaction: boolean
  fixedExpenses: FixedExpense[]
  fixedExpenseApplications: FixedExpenseApplication[]
  /** 고정지출에 아직 연결되지 않은 활성 거래. 후보 확인용으로만 사용합니다. */
  unlinkedTransactions: Transaction[]
}

function sheetMinorFor(categoryId: Transaction['categoryId']): string {
  switch (categoryId) {
    case 'food':
      return '외식비'
    case 'cafe':
      return '카페'
    case 'mart':
      return '마트'
    case 'delivery':
      return '외식비'
    case 'shopping':
      return '의복/미용'
    case 'giftcard':
      return '상품권'
    case 'simplepay':
      return '기타'
    case 'transport':
      return '교통'
    case 'fuel':
      return '자동차'
    case 'telecom':
      return '통신'
    case 'subscription':
      return '구독'
    case 'travel':
      return '기타'
    case 'culture':
      return '기타'
    case 'game':
      return '게임'
    case 'medical':
      return '건강'
    case 'insurance':
      return '보험료'
    case 'living':
      return '생활'
    case 'education':
      return '기타'
    case 'savings':
      return '예적금'
    case 'etc':
    default:
      return '기타'
  }
}

function paymentMethodFor(transaction: Transaction): string {
  if (transaction.paymentMethod) return transaction.paymentMethod
  return transaction.cardId ? '신용카드' : '현금'
}

function toCard(row: CardRow): Card {
  return mergePredefinedCardRules({
    id: row.id,
    name: row.name,
    issuer: row.issuer,
    kind: row.kind === 'check' ? 'check' : 'credit',
    colorFrom: row.color_from,
    colorTo: row.color_to,
    minSpendForBenefits: Number(row.min_spend_for_benefits) || 0,
    monthlyTotalCap: Number(row.monthly_total_cap) || 0,
    baseRate: Number(row.base_rate) || 0,
    baseCap: Number(row.base_cap) || 0,
    benefits: Array.isArray(row.benefits) ? (row.benefits as BenefitRule[]) : [],
    performanceTiers: Array.isArray(row.performance_tiers)
      ? (row.performance_tiers as PerformanceTier[])
      : [],
    active: Boolean(row.active),
  })
}

function fromCard(householdId: string, card: Card) {
  return {
    household_id: householdId,
    id: card.id,
    name: card.name,
    issuer: card.issuer,
    kind: card.kind,
    color_from: card.colorFrom,
    color_to: card.colorTo,
    min_spend_for_benefits: card.minSpendForBenefits,
    monthly_total_cap: card.monthlyTotalCap,
    base_rate: card.baseRate,
    base_cap: card.baseCap,
    benefits: card.benefits,
    performance_tiers: card.performanceTiers ?? [],
    active: card.active,
  }
}

function toFixedExpense(row: FixedExpenseRow): FixedExpense {
  return {
    id: row.id,
    name: row.merchant ?? '',
    amount: Number(row.amount) || 0,
    categoryId:
      (row.category_id as FixedExpense['categoryId'] | null) ??
      appCategoryForSheet(row.category_major, row.category_minor),
    categoryMajor: row.category_major,
    categoryMinor: row.category_minor,
    categoryGroup: row.category_group,
    cardId: row.card_id,
    paymentMethod: row.payment_method ?? undefined,
    dayOfMonth: Number(row.day_of_month) || 1,
    startMonth: row.start_month
      ? String(row.start_month).slice(0, 7)
      : undefined,
    endMonth: row.end_month ? String(row.end_month).slice(0, 7) : undefined,
    memo: row.memo ?? undefined,
    note: row.note ?? undefined,
    active: Boolean(row.active),
  }
}

function fromFixedExpense(householdId: string, fixedExpense: FixedExpense) {
  return {
    household_id: householdId,
    id: fixedExpense.id,
    active: fixedExpense.active,
    start_month: fixedExpense.startMonth
      ? `${fixedExpense.startMonth}-01`
      : null,
    end_month: fixedExpense.endMonth ? `${fixedExpense.endMonth}-01` : null,
    day_of_month: fixedExpense.dayOfMonth,
    category_major: fixedExpense.categoryMajor,
    category_minor: fixedExpense.categoryMinor,
    category_group: fixedExpense.categoryGroup,
    category_id: fixedExpense.categoryId,
    amount: fixedExpense.amount,
    merchant: fixedExpense.name,
    memo: fixedExpense.memo ?? null,
    payment_method: fixedExpense.paymentMethod ?? null,
    note: fixedExpense.note ?? null,
    card_id: fixedExpense.cardId,
    updated_by: 'app',
  }
}

function toTransaction(row: TransactionRow): Transaction {
  const fallbackMerchant =
    (row.merchant && row.merchant.trim()) ||
    (row.memo && row.memo.trim()) ||
    (row.category_minor && row.category_minor.trim()) ||
    '기타 지출'
  const isNonLivingCategory =
    row.category_id === 'savings' ||
    row.category_group === '투자납입' ||
    row.category_major === '투자납입' ||
    row.category_group === '대출상환' ||
    row.category_major === '대출상환'
  return {
    id: row.id,
    date: row.date,
    merchant: fallbackMerchant,
    amount: Number(row.amount) || 0,
    categoryId:
      row.category_minor === '상품권'
        ? 'giftcard'
        : row.category_minor === '보험료'
          ? 'insurance'
          : row.category_minor === '게임'
            ? 'game'
            : row.category_id,
    cardId: row.card_id,
    memo: row.memo ?? undefined,
    excluded: Boolean(row.excluded),
    excludeFromSpend: isNonLivingCategory
      ? false
      : row.category_group === '집계 제외' ||
        isExcludedFromSpend({
          categoryId: row.category_id,
          categoryGroup: row.category_group,
          categoryMajor: row.category_major,
          categoryMinor: row.category_minor,
          merchant: fallbackMerchant,
          memo: row.memo,
          cardId: row.card_id,
        }),
    categoryMajor: row.category_major ?? undefined,
    categoryMinor: row.category_minor ?? undefined,
    categoryGroup: row.category_group ?? undefined,
    correction: Number(row.correction) || 0,
    effectiveAmount: Number(row.effective_amount) || Number(row.amount) || 0,
    paymentMethod: row.payment_method ?? undefined,
    note: row.note ?? undefined,
    status: row.status ?? 'active',
    source: row.source ?? undefined,
    fixedExpenseId: row.fixed_expense_id ?? undefined,
    fixedExpenseMonth: row.fixed_expense_month
      ? String(row.fixed_expense_month).slice(0, 7)
      : undefined,
  }
}

function fromTransaction(householdId: string, transaction: Transaction) {
  const normalized = withSavingsDefaults(transaction)
  const paymentMethod = paymentMethodFor(normalized)
  const usesCard = ['신용카드', '체크카드', '간편결제'].includes(paymentMethod)
  const categoryGroup =
    normalized.excludeFromSpend || normalized.categoryGroup === '집계 제외'
      ? '집계 제외'
      : normalized.categoryGroup === '대출상환' ||
          normalized.categoryMajor === '대출상환'
        ? '대출상환'
        : (normalized.categoryGroup ?? '생활비')
  return {
    household_id: householdId,
    id: normalized.id,
    date: normalized.date,
    merchant: normalized.merchant,
    amount: normalized.amount,
    category_id: normalized.categoryId,
    card_id: usesCard ? normalized.cardId : null,
    memo: normalized.memo ?? null,
    excluded: normalized.excluded ?? false,
    category_major: normalized.categoryMajor ?? '생활비',
    category_minor:
      normalized.categoryMinor ?? sheetMinorFor(normalized.categoryId),
    category_group: categoryGroup,
    correction: normalized.correction ?? 0,
    payment_method: paymentMethod,
    note: normalized.note ?? null,
    status: normalized.status ?? 'active',
    source: normalized.source ?? 'app',
    updated_by: 'app',
    fixed_expense_id: normalized.fixedExpenseId ?? null,
    fixed_expense_month: normalized.fixedExpenseMonth
      ? `${normalized.fixedExpenseMonth}-01`
      : null,
  }
}

async function loadAllTransactions(householdId: string): Promise<TransactionRow[]> {
  const supabase = requireSupabase()
  const pageSize = 500
  const rows: TransactionRow[] = []
  let from = 0

  while (true) {
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('household_id', householdId)
      .order('date', { ascending: false })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1)

    if (error) throw error

    const page = (data ?? []) as TransactionRow[]
    rows.push(...page)

    if (page.length === 0) break
    from += page.length
  }

  return rows
}

export async function loadCloudState(
  householdId: string,
): Promise<CloudSnapshot> {
  const supabase = requireSupabase()

  const [cardsResult, householdResult, transactions, fixedExpenseResult] =
    await Promise.all([
      supabase.from('cards').select('*').eq('household_id', householdId),
      supabase
        .from('households')
        .select('settings')
        .eq('id', householdId)
        .single(),
      loadAllTransactions(householdId),
      supabase
        .from('recurring_expenses')
        .select('*')
        .eq('household_id', householdId)
        .order('created_at', { ascending: true }),
    ])

  if (cardsResult.error) throw cardsResult.error
  if (householdResult.error) throw householdResult.error
  if (fixedExpenseResult.error) throw fixedExpenseResult.error

  const storedSettings =
    householdResult.data?.settings && typeof householdResult.data.settings === 'object'
      ? (householdResult.data.settings as Partial<Settings>)
      : {}

  const visibleTransactions = transactions.filter(
    (row) =>
      (row.status ?? 'active') === 'active' &&
      ((row.category_major ?? '생활비') === '생활비' ||
        row.category_id === 'savings' ||
        row.category_id === 'giftcard' ||
        row.category_minor === '상품권' ||
        row.category_group === '집계 제외' ||
        row.category_group === '대출상환' ||
        row.category_major === '대출상환'),
  )

  const applicationMap = new Map<string, FixedExpenseApplication>()
  for (const row of transactions) {
    if ((row.status ?? 'active') !== 'active' || !row.fixed_expense_id) continue
    const month = row.fixed_expense_month
      ? String(row.fixed_expense_month).slice(0, 7)
      : row.date.slice(0, 7)
    const key = `${row.fixed_expense_id}:${month}`
    if (applicationMap.has(key)) continue
    applicationMap.set(key, {
      fixedExpenseId: row.fixed_expense_id,
      month,
      transactionId: row.id,
      date: row.date,
      amount: Number(row.effective_amount) || Number(row.amount) || 0,
    })
  }

  return {
    state: {
      version: 1,
      cards: ((cardsResult.data ?? []) as CardRow[]).map(toCard),
      transactions: visibleTransactions.map(toTransaction),
      settings: { ...DEFAULT_SETTINGS, ...storedSettings },
    },
    hasAnyTransaction: transactions.length > 0,
    fixedExpenses: ((fixedExpenseResult.data ?? []) as FixedExpenseRow[]).map(
      toFixedExpense,
    ),
    fixedExpenseApplications: [...applicationMap.values()],
    unlinkedTransactions: transactions
      .filter(
        (row) =>
          (row.status ?? 'active') === 'active' && !row.fixed_expense_id,
      )
      .map(toTransaction),
  }
}

export async function getHouseholdInitialized(householdId: string): Promise<boolean> {
  const { data, error } = await requireSupabase()
    .from('households')
    .select('initialized')
    .eq('id', householdId)
    .single()

  if (error) throw error
  return Boolean(data?.initialized)
}

export async function markHouseholdInitialized(householdId: string): Promise<void> {
  const { error } = await requireSupabase()
    .from('households')
    .update({ initialized: true })
    .eq('id', householdId)

  if (error) throw error
}

export async function saveTransactionRemote(
  householdId: string,
  transaction: Transaction,
): Promise<void> {
  const { error } = await requireSupabase()
    .from('transactions')
    .upsert(fromTransaction(householdId, transaction), {
      onConflict: 'household_id,id',
    })

  if (error) throw error
}

/** 같은 달에 이미 반영된 고정지출 거래가 있으면 그 거래를 재사용한다. */
export async function findActiveFixedExpenseTransaction(
  householdId: string,
  fixedExpenseId: string,
  month: string,
): Promise<{ id: string } | null> {
  const { data, error } = await requireSupabase()
    .from('transactions')
    .select('id, date, fixed_expense_month')
    .eq('household_id', householdId)
    .eq('fixed_expense_id', fixedExpenseId)
    .eq('status', 'active')

  if (error) throw error

  const row = (data ?? []).find((item) => {
    const linkedMonth = item.fixed_expense_month
      ? String(item.fixed_expense_month).slice(0, 7)
      : String(item.date).slice(0, 7)
    return linkedMonth === month
  })

  return row ? { id: String(row.id) } : null
}

/** 같은 월에 고정지출과 가맹점·금액이 일치하는 활성 미연결 거래를 찾는다. */
export async function findMatchingUnlinkedFixedExpenseTransaction(
  householdId: string,
  fixedExpense: Pick<FixedExpense, 'id' | 'name' | 'amount' | 'dayOfMonth'>,
  month: string,
  overrides?: { amount?: number; merchant?: string },
): Promise<Transaction | null> {
  const from = `${month}-01`
  const to = `${month}-${String(daysInMonth(month)).padStart(2, '0')}`
  const { data, error } = await requireSupabase()
    .from('transactions')
    .select('*')
    .eq('household_id', householdId)
    .eq('status', 'active')
    .is('fixed_expense_id', null)
    .gte('date', from)
    .lte('date', to)

  if (error) throw error

  const mapped = ((data ?? []) as TransactionRow[]).map(toTransaction)
  return (
    findMatchingUnlinkedFixedExpenseCandidate(
      fixedExpense,
      month,
      mapped,
      overrides,
    ) ?? null
  )
}

/** 사용자가 고른 기존 거래를 고정지출에 연결한다. 거래 내용은 그대로 둔다. */
export async function linkFixedExpenseTransactionRemote(
  householdId: string,
  transactionId: string,
  fixedExpenseId: string,
  month: string,
): Promise<void> {
  const { data, error } = await requireSupabase()
    .from('transactions')
    .update({
      fixed_expense_id: fixedExpenseId,
      fixed_expense_month: `${month}-01`,
      updated_by: 'app',
    })
    .eq('household_id', householdId)
    .eq('id', transactionId)
    .eq('status', 'active')
    .is('fixed_expense_id', null)
    .select('id')

  if (error) throw error
  if (!data || data.length === 0) {
    throw new Error('연결할 수 있는 거래를 찾지 못했어요. 새로고침 후 다시 시도해 주세요.')
  }
}

export async function deleteTransactionRemote(
  householdId: string,
  id: string,
): Promise<void> {
  const { error } = await requireSupabase()
    .from('transactions')
    .update({
      status: 'canceled',
      canceled_at: new Date().toISOString(),
      cancel_reason: '앱에서 취소',
      // 시드·Muse가 만든 거래의 출처 표식은 취소해도 유지한다.
      updated_by: 'app',
    })
    .eq('household_id', householdId)
    .eq('id', id)

  if (error) throw error
}

export async function saveCardRemote(
  householdId: string,
  card: Card,
): Promise<void> {
  const { error } = await requireSupabase()
    .from('cards')
    .upsert(fromCard(householdId, card), {
      onConflict: 'household_id,id',
    })

  if (error) {
    if (
      error.code === '42703' &&
      error.message.includes('performance_tiers')
    ) {
      throw new Error(
        'Supabase에 카드 구간 컬럼이 없어요. supabase/schema.sql을 다시 실행해 주세요.',
      )
    }
    throw error
  }
}

export async function deleteCardRemote(
  householdId: string,
  id: string,
): Promise<void> {
  const { error } = await requireSupabase()
    .from('cards')
    .delete()
    .eq('household_id', householdId)
    .eq('id', id)

  if (error) throw error
}

export async function saveFixedExpenseRemote(
  householdId: string,
  fixedExpense: FixedExpense,
): Promise<void> {
  const { error } = await requireSupabase()
    .from('recurring_expenses')
    .upsert(fromFixedExpense(householdId, fixedExpense), {
      onConflict: 'id',
    })

  if (error) throw error
}

export async function deactivateFixedExpenseRemote(
  householdId: string,
  id: string,
): Promise<void> {
  const { error } = await requireSupabase()
    .from('recurring_expenses')
    .update({
      active: false,
      updated_by: 'app',
    })
    .eq('household_id', householdId)
    .eq('id', id)

  if (error) throw error
}

export async function saveSettingsRemote(
  householdId: string,
  settings: Settings,
): Promise<void> {
  const { error } = await requireSupabase()
    .from('households')
    .update({ settings })
    .eq('id', householdId)

  if (error) throw error
}

export async function clearCloudTransactions(householdId: string): Promise<void> {
  const supabase = requireSupabase()
  const canceledAt = new Date().toISOString()

  const { error: livingError } = await supabase
    .from('transactions')
    .update({
      status: 'canceled',
      canceled_at: canceledAt,
      cancel_reason: '생활비 전체 비우기',
      source: 'app',
      updated_by: 'app',
    })
    .eq('household_id', householdId)
    .eq('status', 'active')
    .eq('category_major', '생활비')

  if (livingError) throw livingError

  const { error: savingsError } = await supabase
    .from('transactions')
    .update({
      status: 'canceled',
      canceled_at: canceledAt,
      cancel_reason: '저축 내역 전체 비우기',
      source: 'app',
      updated_by: 'app',
    })
    .eq('household_id', householdId)
    .eq('status', 'active')
    .eq('category_id', 'savings')
    .is('fixed_expense_id', null)

  if (savingsError) throw savingsError
}

export async function replaceCloudState(
  householdId: string,
  state: AppState,
): Promise<void> {
  const cardIds = new Set(state.cards.map((card) => card.id))

  const cards = state.cards.map((card) => fromCard(householdId, card))
  const transactions = state.transactions.map((transaction) =>
    fromTransaction(householdId, {
      ...transaction,
      cardId:
        transaction.cardId && cardIds.has(transaction.cardId)
          ? transaction.cardId
          : null,
    }),
  )

  const { error } = await requireSupabase().rpc('replace_household_state', {
    p_household_id: householdId,
    p_cards: cards,
    p_transactions: transactions,
    p_settings: state.settings,
  })

  if (error) throw error
}
