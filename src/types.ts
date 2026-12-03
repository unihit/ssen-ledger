import type { ShoppingEvent } from './lib/shoppingEvents'

export type CategoryId =
  | 'food'
  | 'cafe'
  | 'mart'
  | 'delivery'
  | 'shopping'
  | 'giftcard'
  | 'simplepay'
  | 'transport'
  | 'fuel'
  | 'telecom'
  | 'subscription'
  | 'travel'
  | 'culture'
  | 'game'
  | 'medical'
  | 'insurance'
  | 'living'
  | 'housing'
  | 'events'
  | 'dues'
  | 'donation'
  | 'education'
  | 'savings'
  | 'etc'

export interface Category {
  id: CategoryId
  label: string
  emoji: string
  color: string
}

export interface BenefitRule {
  id: string
  categoryId: CategoryId
  /** 0.1 = 10% */
  rate: number
  /** 월 할인/적립 한도(원) */
  monthlyCap: number
  /** 이 혜택이 열리는 전월 실적(원). 없으면 카드 기본 실적 기준 */
  minSpend?: number
  /** 건당 최소 결제 금액(원). 이 금액 미만 결제는 혜택 계산에서 제외 */
  minTransactionAmount?: number
  /** 건당 최대 할인/적립 한도(원). 없으면 월 한도만 적용 */
  maxBenefitPerTx?: number
  /** 정률(rate) 대신 건당 고정 할인/적립 금액(원) */
  fixedBenefit?: number
  /** 월 최대 혜택 적용 횟수 */
  maxCountPerMonth?: number
  /** 특정 가맹점 전용 혜택일 때 대상 가맹점 키워드 목록 (예: ['아웃백', 'VIPS']). 비어 있거나 없으면 카테고리 전체 적용 */
  merchants?: string[]
  /** 카테고리와 별개로 혜택 대상에 포함할 결제수단 (예: 간편결제) */
  paymentMethods?: string[]
  note?: string
}

export interface TransactionDraft {
  categoryId?: CategoryId
  amount?: number
  merchant?: string
  cardId?: string | null
  paymentMethod?: string
}

export type CardKind = 'credit' | 'check'

export interface PerformanceTier {
  /** 이 구간이 적용되는 전월 실적 기준(원) */
  minSpend: number
  /** 이 구간의 월 통합 할인/적립 한도(원) */
  monthlyTotalCap: number
}

export interface CardEvent {
  title: string
  targetAmount: number
  deadline: string
  requireSimplePay?: boolean
  minSimplePayAmount?: number
  reward?: string
  note?: string
}

export interface Card {
  id: string
  name: string
  issuer: string
  kind: CardKind
  colorFrom: string
  colorTo: string
  /** 혜택을 받기 위한 전월 실적 기준(원) */
  minSpendForBenefits: number
  /** 월 통합 할인/적립 한도(원). 전월 실적 구간에 해당하지 않을 때 사용 */
  monthlyTotalCap: number
  /** 전월 실적 구간별 통합 한도. 없으면 monthlyTotalCap을 모든 구간에 사용 */
  performanceTiers?: PerformanceTier[]
  /** 신규 발급 실적 유예 적용 월 (예: ['2026-11', '2026-12']) */
  gracePeriodMonths?: string[]
  /** 신규 카드 발급 이벤트 추적 정보 */
  event?: CardEvent
  /** 기본 적립률 */
  baseRate: number
  /** 기본 적립 월 한도(원) */
  baseCap: number
  benefits: BenefitRule[]
  active: boolean
}

export interface Transaction {
  id: string
  /** YYYY-MM-DD */
  date: string
  merchant: string
  amount: number
  categoryId: CategoryId
  /** null 이면 현금/계좌 결제 */
  cardId: string | null
  memo?: string
  /** 실적/혜택 계산에서 제외 */
  excluded?: boolean
  /** 총 지출·예산 집계에서 제외 (실적 채움용 문화상품권 등) */
  excludeFromSpend?: boolean
  /** 시트의 거래유형(대분류). 예: 생활비, 대출상환 */
  categoryMajor?: string
  /** 시트의 분류(소분류). 예: 주거, 차입원금상환 */
  categoryMinor?: string
  /** 시트의 집계 위치. 예: 생활비, 집계 제외 */
  categoryGroup?: string
  /** 시트의 보정 금액 */
  correction?: number
  /** 금액 + 보정 */
  effectiveAmount?: number
  /** 시트의 결제수단 */
  paymentMethod?: string
  /** 시트의 비고 */
  note?: string
  status?: 'active' | 'canceled'
  source?: string
  /** 고정지출 규칙에서 반영된 거래면 해당 규칙 ID */
  fixedExpenseId?: string
  /** 고정지출을 반영한 대상 월 (YYYY-MM) */
  fixedExpenseMonth?: string
}

/**
 * 고정지출 규칙. `transactions`에 실제 거래로 반영되기 전까지는
 * 지출로 집계하지 않습니다.
 */
export interface FixedExpense {
  id: string
  name: string
  amount: number
  /** 앱에서 보여줄 카테고리 */
  categoryId: CategoryId
  /** 시트 분류 대분류. 예: 생활비, 투자납입, 대출상환 */
  categoryMajor: string
  /** 시트 분류 소분류. 예: 주거, IRP·연금, 차입원금상환 */
  categoryMinor: string
  /** 집계 위치. 예: 생활비, 투자납입, 대출상환 */
  categoryGroup: string
  /** null 이면 현금/계좌 */
  cardId: string | null
  paymentMethod?: string
  /** 1~31. 31은 말일로 계산 */
  dayOfMonth: number
  /** YYYY-MM */
  startMonth?: string
  /** YYYY-MM */
  endMonth?: string
  memo?: string
  note?: string
  active: boolean
}

/** 특정 월에 고정지출이 실제 거래로 반영된 기록 */
export interface FixedExpenseApplication {
  fixedExpenseId: string
  /** YYYY-MM */
  month: string
  transactionId: string
  /** 실제 결제일 (YYYY-MM-DD) */
  date: string
  amount: number
}

export type CardSortMode = 'requirement' | 'spend' | 'default'

export interface Settings {
  monthlyIncome: number
  monthlyBudget: number
  /** 월 저축 목표 */
  monthlyGoal: number
  categoryBudgets: Partial<Record<CategoryId, number>>
  /** 즐겨찾기(우선 고정) 카드 ID 목록 */
  favoriteCardIds?: string[]
  /** 카드 정렬 모드: 'requirement' (실적 임박순) | 'spend' (결제 많은 순) | 'default' (기본순) */
  cardSortMode?: CardSortMode
  /** API(Muse) 등으로 추가/수정한 커스텀 쇼핑 할인 시즌 목록 */
  shoppingEvents?: ShoppingEvent[]
}

export interface AppState {
  version: number
  cards: Card[]
  transactions: Transaction[]
  settings: Settings
}
