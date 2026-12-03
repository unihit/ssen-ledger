import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  FilterDropdown,
  type FilterDropdownOption,
} from '../components/FilterDropdown'
import { Icon } from '../components/Icon'
import { Badge, EmptyState, MonthPicker } from '../components/ui'
import { CATEGORIES, categoryOf, isSavingsCategory } from '../data/categories'
import { isExcludedFromSpend, isLivingExpense, isLoanRepayment } from '../lib/analytics'
import { benefitRuleForTransaction } from '../lib/benefits'
import { formatDateKo, formatDateShort, todayISO, weekdayOf } from '../lib/date'
import {
  fixedExpenseCandidates,
  fixedExpenseDayLabel,
  fixedExpenseDisplayAmount,
  fixedExpenseStatus,
  fixedExpensesForMonth,
  fixedExpenseStatusLabel,
  isSavingsFixedExpense,
} from '../lib/fixedExpenses'
import { won, wonShort } from '../lib/format'
import { shoppingEventForDate } from '../lib/shoppingEvents'
import { useApp } from '../store'
import type { FixedExpense, Transaction } from '../types'

type CardFilter = 'all' | 'cash' | string
type SpendTypeFilter = 'all' | 'actual' | 'excluded' | 'savings' | 'loan'

export const LedgerPage = memo(function LedgerPage({
  active = true,
  onAdd,
  onEdit,
  onApplyFixedExpense,
  onLinkFixedExpense,
}: {
  active?: boolean
  onAdd: () => void
  onEdit: (transaction: Transaction) => void
  onApplyFixedExpense: (
    fixedExpense: FixedExpense,
    candidates?: Transaction[],
  ) => void
  onLinkFixedExpense: (fixedExpense: FixedExpense, transactionId: string) => void
}) {
  const {
    state,
    month,
    setMonth,
    fixedExpenses,
    fixedExpenseApplications,
    unlinkedTransactions,
    cloudEnabled,
    updateTransaction,
  } = useApp()
  const [spendTypeFilter, setSpendTypeFilter] = useState<SpendTypeFilter>('all')
  const [categoryFilter, setCategoryFilter] = useState<'all' | (typeof CATEGORIES)[number]['id']>(
    'all',
  )
  const [cardFilter, setCardFilter] = useState<CardFilter>('all')
  const [openDropdown, setOpenDropdown] = useState<'category' | 'card' | null>(
    null,
  )
  const [query, setQuery] = useState('')
  const [isFixedCollapsed, setIsFixedCollapsed] = useState<boolean>(() => {
    return localStorage.getItem('ssen-ledger-fixed-collapsed') === 'true'
  })

  const toggleFixedCollapsed = () => {
    setIsFixedCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem('ssen-ledger-fixed-collapsed', String(next))
      } catch {
        // 무시
      }
      return next
    })
  }

  const paymentMethodLabel = (transaction: Transaction) => {
    if (transaction.cardId) {
      const card = state.cards.find((item) => item.id === transaction.cardId)
      const name = card?.name ?? '카드'
      return transaction.paymentMethod === '간편결제' ? `${name} (간편결제)` : name
    }
    if (transaction.paymentMethod === '간편결제') {
      return '페이머니 (간편결제)'
    }
    return transaction.paymentMethod || '현금·계좌'
  }

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return state.transactions
      .filter((transaction) => transaction.date.startsWith(month))
      .filter((transaction) => {
        if (spendTypeFilter === 'all') return true
        if (spendTypeFilter === 'actual') {
          return isLivingExpense(transaction)
        }
        if (spendTypeFilter === 'excluded') {
          return (
            !isSavingsCategory(transaction.categoryId) &&
            !isLoanRepayment(transaction) &&
            !isLivingExpense(transaction)
          )
        }
        if (spendTypeFilter === 'savings') {
          return isSavingsCategory(transaction.categoryId)
        }
        if (spendTypeFilter === 'loan') {
          return isLoanRepayment(transaction)
        }
        return true
      })
      .filter((transaction) =>
        categoryFilter === 'all' ? true : transaction.categoryId === categoryFilter,
      )
      .filter((transaction) => {
        if (cardFilter === 'all') return true
        if (cardFilter === 'simplepay') return transaction.paymentMethod === '간편결제'
        if (cardFilter === 'cash') return transaction.cardId === null
        return transaction.cardId === cardFilter
      })
      .filter((transaction) => {
        if (!keyword) return true
        const categoryLabel = categoryOf(transaction.categoryId).label
        const minor = transaction.categoryMinor ?? ''
        const group = transaction.categoryGroup ?? ''
        return (
          transaction.merchant.toLowerCase().includes(keyword) ||
          categoryLabel.includes(keyword) ||
          minor.includes(keyword) ||
          group.toLowerCase().includes(keyword) ||
          (transaction.memo ?? '').toLowerCase().includes(keyword)
        )
      })
      .sort((a, b) => {
        if (a.date !== b.date) return a.date < b.date ? 1 : -1
        return a.id < b.id ? 1 : -1
      })
  }, [state.transactions, month, spendTypeFilter, categoryFilter, cardFilter, query])

  const groups = useMemo(() => {
    const map = new Map<string, Transaction[]>()
    for (const transaction of filtered) {
      const list = map.get(transaction.date) ?? []
      list.push(transaction)
      map.set(transaction.date, list)
    }
    return [...map.entries()]
  }, [filtered])

  const groupsRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!active) return
    const container = groupsRef.current
    const topbar = document.querySelector('.topbar')
    if (!container || !topbar) return
    let frame = 0
    const update = () => {
      frame = 0
      const edge = topbar.getBoundingClientRect().bottom
      container.querySelectorAll<HTMLElement>('.tx-group__head').forEach((head) => {
        head.classList.toggle('is-stuck', head.getBoundingClientRect().top <= edge + 0.5)
      })
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(topbar)
    observer.observe(container)
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [groups, active])

  const monthTransactions = useMemo(
    () =>
      state.transactions.filter((transaction) =>
        transaction.date.startsWith(month),
      ),
    [state.transactions, month],
  )

  const monthSpending = useMemo(
    () =>
      monthTransactions.filter(
        (t) => !isSavingsCategory(t.categoryId) && !isLoanRepayment(t),
      ),
    [monthTransactions],
  )
  const monthActualSpending = useMemo(
    () => monthSpending.filter((t) => isLivingExpense(t)),
    [monthSpending],
  )
  const monthSpendExcluded = useMemo(
    () => monthSpending.filter((t) => !isLivingExpense(t)),
    [monthSpending],
  )
  const monthSavings = useMemo(
    () => monthTransactions.filter((t) => isSavingsCategory(t.categoryId)),
    [monthTransactions],
  )
  const total = useMemo(
    () => monthActualSpending.reduce((sum, t) => sum + t.amount, 0),
    [monthActualSpending],
  )
  const spendExcludedTotal = useMemo(
    () => monthSpendExcluded.reduce((sum, t) => sum + t.amount, 0),
    [monthSpendExcluded],
  )
  const savingsTotal = useMemo(
    () => monthSavings.reduce((sum, t) => sum + t.amount, 0),
    [monthSavings],
  )
  const excludedCount = useMemo(
    () => monthSpending.filter((t) => t.excluded).length,
    [monthSpending],
  )

  const fixedItems = fixedExpensesForMonth(fixedExpenses, month)
    .map((fixedExpense) => {
      const fixedStatus = fixedExpenseStatus(
        fixedExpense,
        month,
        fixedExpenseApplications,
        todayISO(),
        state.transactions,
      )
      return {
        fixedExpense,
        candidates: fixedExpenseCandidates(
          fixedExpense,
          month,
          cloudEnabled ? unlinkedTransactions : state.transactions,
          fixedExpenseApplications,
        ),
        ...fixedStatus,
        displayAmount: fixedExpenseDisplayAmount(
          fixedExpense,
          fixedStatus.status,
          fixedStatus.application,
        ),
      }
    })
    .sort((a, b) => {
      const dateCmp = a.dueDate.localeCompare(b.dueDate)
      if (dateCmp !== 0) return dateCmp
      return a.fixedExpense.name.localeCompare(b.fixedExpense.name)
    })
  const fixedTotal = fixedItems.reduce(
    (sum, item) => sum + item.displayAmount,
    0,
  )
  const fixedRecorded = fixedItems.filter(
    (item) => item.status === 'recorded',
  ).length
  const fixedSavingsTotal = fixedItems
    .filter((item) => isSavingsFixedExpense(item.fixedExpense))
    .reduce((sum, item) => sum + item.displayAmount, 0)

  const spendTypeCounts = useMemo(() => {
    let actual = 0
    let excluded = 0
    let savingsCount = 0
    let loan = 0
    for (const tx of monthTransactions) {
      if (isSavingsCategory(tx.categoryId)) {
        savingsCount += 1
      } else if (isLoanRepayment(tx)) {
        loan += 1
      } else if (isLivingExpense(tx)) {
        actual += 1
      } else {
        excluded += 1
      }
    }
    return {
      all: monthTransactions.length,
      actual,
      excluded,
      savings: savingsCount,
      loan,
    }
  }, [monthTransactions])

  const categoryOptions = useMemo<FilterDropdownOption[]>(() => {
    const counts = new Map<string, number>()
    for (const tx of monthTransactions) {
      counts.set(tx.categoryId, (counts.get(tx.categoryId) ?? 0) + 1)
    }
    return [
      {
        value: 'all',
        label: '모든 카테고리',
        count: monthTransactions.length,
      },
      ...CATEGORIES.map((category) => {
        const count = counts.get(category.id) ?? 0
        return {
          value: category.id,
          label: category.label,
          emoji: category.emoji,
          count,
          muted: count === 0,
        }
      }),
    ]
  }, [monthTransactions])

  const cardOptions = useMemo<FilterDropdownOption[]>(() => {
    const counts = new Map<string, number>()
    let simplepayCount = 0
    let cashCount = 0
    for (const tx of monthTransactions) {
      if (tx.paymentMethod === '간편결제') simplepayCount += 1
      if (tx.cardId === null) cashCount += 1
      else counts.set(tx.cardId, (counts.get(tx.cardId) ?? 0) + 1)
    }

    const favoriteIds = state.settings.favoriteCardIds ?? []
    const favOrder = new Map(favoriteIds.map((id, index) => [id, index]))
    const orderedCards = [...state.cards].sort((a, b) => {
      const aFav = favOrder.get(a.id)
      const bFav = favOrder.get(b.id)
      if (aFav !== undefined && bFav !== undefined) return aFav - bFav
      if (aFav !== undefined) return -1
      if (bFav !== undefined) return 1
      return 0
    })

    return [
      {
        value: 'all',
        label: '모든 결제수단',
        count: monthTransactions.length,
      },
      {
        value: 'simplepay',
        label: '간편결제',
        emoji: '⚡',
        count: simplepayCount,
        muted: simplepayCount === 0,
      },
      {
        value: 'cash',
        label: '현금·계좌',
        emoji: '💵',
        count: cashCount,
        muted: cashCount === 0,
      },
      ...orderedCards.map((card) => {
        const count = counts.get(card.id) ?? 0
        return {
          value: card.id,
          label: card.active ? card.name : `${card.name} (숨김)`,
          dotGradient: [card.colorFrom, card.colorTo] as [string, string],
          favorite: favOrder.has(card.id),
          count,
          muted: count === 0,
        }
      }),
    ]
  }, [monthTransactions, state.cards, state.settings.favoriteCardIds])

  const unredeemedGiftCards = useMemo(() => {
    return monthTransactions.filter((tx) => {
      const isGift =
        tx.categoryId === 'giftcard' ||
        tx.categoryMinor === '상품권' ||
        /상품권|북앤라이프|도서문화|해피머니|컬쳐랜드|포인트리|리브머니/i.test(tx.merchant)
      if (!isGift) return false
      if (tx.note && /\[redeemed:true/i.test(tx.note)) return false
      return true
    })
  }, [monthTransactions])

  const [cashoutSuccessMsg, setCashoutSuccessMsg] = useState('')
  const [isCashoutLoading, setIsCashoutLoading] = useState(false)

  const handleCashoutAll = async () => {
    if (unredeemedGiftCards.length === 0) return
    setIsCashoutLoading(true)
    try {
      const today = todayISO()
      let totalRedeemed = 0
      for (const card of unredeemedGiftCards) {
        const isPointree = /포인트리|리브머니/i.test(card.merchant)
        let redeemedAmount = card.amount
        if (!isPointree) {
          const count = Math.max(1, Math.round(card.amount / 46000))
          const faceValue = count * 50000
          redeemedAmount = Math.round(faceValue * 0.92)
        }
        totalRedeemed += redeemedAmount
        const existingNote = (card.note ?? '').replace(/\[redeemed:[^\]]+\]/g, '').trim()
        const newNote = `${existingNote} [redeemed:true redeemed_at:${today} redeemed_amount:${redeemedAmount}]`.trim()
        updateTransaction({
          ...card,
          note: newNote,
          categoryGroup: '집계 제외',
          excludeFromSpend: true,
        })
      }
      setCashoutSuccessMsg(
        `${unredeemedGiftCards.length}건 상품권 현금화 완료 (총 입금: ${won(totalRedeemed)})`,
      )
      setTimeout(() => setCashoutSuccessMsg(''), 4000)
    } finally {
      setIsCashoutLoading(false)
    }
  }

  const hasActiveFilter =
    spendTypeFilter !== 'all' ||
    categoryFilter !== 'all' ||
    cardFilter !== 'all' ||
    query.trim() !== ''

  const resetFilters = () => {
    setSpendTypeFilter('all')
    setCategoryFilter('all')
    setCardFilter('all')
    setQuery('')
  }

  return (
    <div className="page">
      <header className="page-head page-head--ledger">
        <div>
          <p className="page-head__eyebrow">LEDGER</p>
          <h1>가계부</h1>
        </div>
        <div className="page-head__actions">
          <MonthPicker month={month} onChange={setMonth} />
          <button
            type="button"
            className="btn btn--primary page-head__add-btn"
            onClick={onAdd}
          >
            <Icon name="plus" size={18} />
            내역 추가
          </button>
        </div>
      </header>

      <section className="ledger-summary panel">
        <div className="ledger-summary__hero">
          <div className="ledger-summary__hero-main">
            <span className="ledger-summary__label">
              총 지출
              {hasActiveFilter && (
                <Badge tone="accent">필터 적용됨</Badge>
              )}
            </span>
            <strong className="ledger-summary__total">{won(total)}</strong>
          </div>
          {savingsTotal > 0 && (
            <div className="ledger-summary__hero-savings">
              <span>이번 달 저축</span>
              <strong>+{won(savingsTotal)}</strong>
            </div>
          )}
        </div>
        <div className="ledger-summary__grid">
          <div className="ledger-summary__stat">
            <span>결제 건수</span>
            <strong>{monthActualSpending.length}건</strong>
          </div>
          <div className="ledger-summary__stat">
            <span>건당 평균</span>
            <strong>
              {won(
                monthActualSpending.length
                  ? total / monthActualSpending.length
                  : 0,
              )}
            </strong>
          </div>
          {monthSpendExcluded.length > 0 && (
            <div className="ledger-summary__stat ledger-summary__stat--accent">
              <span>실적 채움(지출 제외)</span>
              <strong>{won(spendExcludedTotal)}</strong>
            </div>
          )}
          {excludedCount > 0 && (
            <div className="ledger-summary__stat">
              <span>실적 제외</span>
              <strong>{excludedCount}건</strong>
            </div>
          )}
        </div>
      </section>

      <section className="panel fixed-panel">
        <header
          className={`panel__head panel__head--clickable${
            isFixedCollapsed ? ' panel__head--collapsed' : ''
          }`}
          onClick={toggleFixedCollapsed}
          role="button"
          tabIndex={0}
          aria-expanded={!isFixedCollapsed}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              toggleFixedCollapsed()
            }
          }}
        >
          <div>
            <h2>
              <Icon name="ledger" size={18} /> 이번 달 고정지출·저축
              <span className="fixed-panel__toggle-icon">
                <Icon
                  name={isFixedCollapsed ? 'chevronDown' : 'chevronUp'}
                  size={16}
                />
              </span>
            </h2>
            {!isFixedCollapsed && (
              <p>실제 결제 후 [반영] 버튼을 눌러야 가계부에 기록돼요.</p>
            )}
          </div>
          <div className="fixed-panel__summary">
            <strong>{won(fixedTotal)}</strong>
            <span>
              {fixedRecorded}/{fixedItems.length} 반영
              {fixedSavingsTotal > 0
                ? ` · 저축 ${won(fixedSavingsTotal)}`
                : ''}
            </span>
          </div>
        </header>

        {!isFixedCollapsed &&
          (fixedItems.length === 0 ? (
            <EmptyState
              emoji="📌"
              title="이번 달 고정지출·저축이 없어요"
              body="설정에서 고정지출·저축을 등록하면 매월 반영 후보를 보여드려요."
            />
          ) : (
            <ul className="fixed-list">
              {fixedItems.map(
                ({
                  fixedExpense,
                  status,
                  dueDate,
                  application,
                  dDayLabel,
                  candidates,
                  displayAmount,
                }) => {
                  const category = categoryOf(fixedExpense.categoryId)
                  const card = fixedExpense.cardId
                    ? state.cards.find(
                        (item) => item.id === fixedExpense.cardId,
                      )
                    : undefined
                  return (
                    <li
                      className={`fixed-row fixed-row--${status}`}
                      key={fixedExpense.id}
                    >
                      <span
                        className="fixed-row__icon"
                        style={{ background: `${category.color}18` }}
                      >
                        {category.emoji}
                      </span>
                      <div className="fixed-row__main">
                        <strong className="fixed-row__title">
                          <span className="fixed-row__name">
                            {fixedExpense.name}
                          </span>
                          <Badge
                            tone={
                              status === 'recorded'
                                ? 'success'
                                : status === 'due'
                                  ? 'warn'
                                  : 'neutral'
                            }
                          >
                            {fixedExpenseStatusLabel(status)}
                            {status !== 'recorded' && dDayLabel
                              ? ` · ${dDayLabel}`
                              : ''}
                          </Badge>
                        </strong>
                        <span className="fixed-row__meta">
                          매월 {fixedExpenseDayLabel(fixedExpense.dayOfMonth)} ·{' '}
                          {isSavingsFixedExpense(fixedExpense)
                            ? '저축'
                            : category.label}{' '}
                          ·{' '}
                          {card?.name ??
                            fixedExpense.paymentMethod ??
                            '현금·계좌'}
                        </span>
                        <small className="fixed-row__date">
                          {status === 'recorded'
                            ? `${formatDateShort(
                                application?.date ?? dueDate,
                              )} 반영 완료`
                            : `${formatDateShort(dueDate)} 결제 예정`}
                        </small>
                        {status !== 'recorded' && candidates.length > 0 && (
                          <div className="fixed-candidates">
                            <span className="fixed-candidates__title">
                              이번 달에 일치하는 거래가 이미 있어요
                            </span>
                            <ul>
                              {candidates.map((candidate) => (
                                <li key={candidate.id}>
                                  <span>
                                    {formatDateShort(candidate.date)} ·{' '}
                                    {candidate.merchant} ·{' '}
                                    {categoryOf(candidate.categoryId).label} ·{' '}
                                    {won(candidate.amount)}
                                  </span>
                                  <button
                                    type="button"
                                    className="btn btn--tiny btn--ghost"
                                    onClick={() =>
                                      onLinkFixedExpense(
                                        fixedExpense,
                                        candidate.id,
                                      )
                                    }
                                  >
                                    이 거래 연결
                                  </button>
                                </li>
                              ))}
                            </ul>
                            <small>
                              연결하지 않고 새 거래로 반영할 수도 있어요.
                            </small>
                          </div>
                        )}
                      </div>
                      <div className="fixed-row__side">
                        <strong>{won(displayAmount)}</strong>
                        {status === 'recorded' &&
                          displayAmount !== fixedExpense.amount && (
                            <small className="fixed-row__planned">
                              기준 {won(fixedExpense.amount)}
                            </small>
                          )}
                        {status === 'recorded' ? (
                          <span className="fixed-row__done">
                            <Icon name="check" size={14} /> 완료
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn--tiny btn--primary"
                            onClick={() =>
                              onApplyFixedExpense(fixedExpense, candidates)
                            }
                          >
                            반영
                          </button>
                        )}
                      </div>
                    </li>
                  )
                },
              )}
            </ul>
          ))}
      </section>

      {unredeemedGiftCards.length > 0 && (
        <aside className="unredeemed-banner" aria-label="미현금화 상품권 안내">
          <div className="unredeemed-banner__body">
            <span className="unredeemed-banner__badge">미현금화</span>
            <div className="unredeemed-banner__text">
              <strong>미현금화 상품권 {unredeemedGiftCards.length}건</strong>
              <span>
                {won(unredeemedGiftCards.reduce((s, c) => s + c.amount, 0))} 미현금화
              </span>
            </div>
          </div>
          <button
            type="button"
            className="btn btn--tiny btn--primary unredeemed-banner__btn"
            onClick={handleCashoutAll}
            disabled={isCashoutLoading}
          >
            {isCashoutLoading ? '처리 중...' : '전부 현금화'}
          </button>
        </aside>
      )}
      {cashoutSuccessMsg && (
        <div className="unredeemed-banner__toast">{cashoutSuccessMsg}</div>
      )}

      <section className="filters panel">
        <div className="filters__top">
          <div className="search">
            <Icon name="search" size={18} />
            <input
              type="search"
              placeholder="결제·저축처, 카테고리, 메모 검색"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label="결제·저축 내역 검색"
            />
            {query && (
              <button
                type="button"
                className="search__clear"
                onClick={() => setQuery('')}
                aria-label="검색어 지우기"
              >
                <Icon name="close" size={14} />
              </button>
            )}
          </div>
          {hasActiveFilter && (
            <button
              type="button"
              className="filters__reset-btn"
              onClick={resetFilters}
            >
              <Icon name="close" size={13} />
              초기화
            </button>
          )}
        </div>

        <div
          className="filters__chips"
          role="tablist"
          aria-label="지출 분류 필터"
        >
          <button
            type="button"
            role="tab"
            aria-selected={spendTypeFilter === 'all'}
            className={`filter-chip${spendTypeFilter === 'all' ? ' is-active' : ''}`}
            onClick={() => setSpendTypeFilter('all')}
          >
            전체 <span className="filter-chip__count">{spendTypeCounts.all}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={spendTypeFilter === 'actual'}
            className={`filter-chip${spendTypeFilter === 'actual' ? ' is-active' : ''}`}
            onClick={() => setSpendTypeFilter('actual')}
          >
            실지출{' '}
            <span className="filter-chip__count">{spendTypeCounts.actual}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={spendTypeFilter === 'excluded'}
            className={`filter-chip${spendTypeFilter === 'excluded' ? ' is-active' : ''}`}
            onClick={() => setSpendTypeFilter('excluded')}
          >
            실적 인정{' '}
            <span className="filter-chip__count">
              {spendTypeCounts.excluded}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={spendTypeFilter === 'savings'}
            className={`filter-chip${spendTypeFilter === 'savings' ? ' is-active' : ''}`}
            onClick={() => setSpendTypeFilter('savings')}
          >
            저축{' '}
            <span className="filter-chip__count">{spendTypeCounts.savings}</span>
          </button>
          {(spendTypeCounts.loan > 0 || spendTypeFilter === 'loan') && (
            <button
              type="button"
              role="tab"
              aria-selected={spendTypeFilter === 'loan'}
              className={`filter-chip${spendTypeFilter === 'loan' ? ' is-active' : ''}`}
              onClick={() => setSpendTypeFilter('loan')}
            >
              대출상환{' '}
              <span className="filter-chip__count">{spendTypeCounts.loan}</span>
            </button>
          )}
        </div>

        <div className="filters__selects">
          <FilterDropdown
            label="카테고리 필터"
            value={categoryFilter}
            options={categoryOptions}
            open={openDropdown === 'category'}
            onOpenChange={(next) => setOpenDropdown(next ? 'category' : null)}
            onChange={(next) =>
              setCategoryFilter(next as typeof categoryFilter)
            }
            columns={2}
          />
          <FilterDropdown
            label="카드 필터"
            value={cardFilter}
            options={cardOptions}
            open={openDropdown === 'card'}
            onOpenChange={(next) => setOpenDropdown(next ? 'card' : null)}
            onChange={(next) => setCardFilter(next)}
            columns={1}
          />
        </div>
      </section>

      {groups.length === 0 ? (
        <div className="panel">
          <EmptyState
            emoji="🔍"
            title="조건에 맞는 내역이 없어요"
            body="검색어나 필터를 바꿔보거나 새 결제·저축을 추가해 보세요."
          />
        </div>
      ) : (
        <div className="tx-groups" ref={groupsRef}>
          {groups.map(([date, items]) => {
            const daySpend = items
              .filter((transaction) => isLivingExpense(transaction))
              .reduce((sum, transaction) => sum + transaction.amount, 0)
            const daySavings = items
              .filter((transaction) => isSavingsCategory(transaction.categoryId))
              .reduce((sum, transaction) => sum + transaction.amount, 0)
            const dayExcluded = items
              .filter(
                (transaction) =>
                  !isSavingsCategory(transaction.categoryId) &&
                  !isLoanRepayment(transaction) &&
                  !isLivingExpense(transaction),
              )
              .reduce((sum, transaction) => sum + transaction.amount, 0)
            const dayLoan = items
              .filter((transaction) => isLoanRepayment(transaction))
              .reduce((sum, transaction) => sum + transaction.amount, 0)
            const wday = weekdayOf(date)
            const dayToneClass =
              wday === 0 ? ' is-sun' : wday === 6 ? ' is-sat' : ''
            const dayEvent = shoppingEventForDate(
              date,
              state.settings.shoppingEvents,
            )
            return (
              <section className="tx-group" key={date}>
                <header className="tx-group__head">
                  <span className={`tx-group__date${dayToneClass}`}>
                    <strong>{formatDateKo(date)}</strong>
                    <span className="tx-group__count">{items.length}건</span>
                    {dayEvent && (
                      <span className="tx-group__event" title={dayEvent.tip}>
                        {dayEvent.emoji} {dayEvent.name}
                      </span>
                    )}
                  </span>
                  <span className="tx-group__sum">
                    {daySpend > 0 ? (
                      <strong className="tx-group__spend">
                        {won(daySpend)}
                      </strong>
                    ) : dayExcluded > 0 || dayLoan > 0 ? (
                      <span className="tx-group__spend tx-group__spend--zero">
                        지출 0원
                      </span>
                    ) : null}
                    {daySavings > 0 && (
                      <small className="tx-group__savings">
                        +저축 {won(daySavings)}
                      </small>
                    )}
                  </span>
                </header>
                <ul className="tx-list panel">
                  {items.map((transaction) => {
                    const category = categoryOf(transaction.categoryId)
                    const savings = isSavingsCategory(transaction.categoryId)
                    const loanRepayment = isLoanRepayment(transaction)
                    const isExcluded =
                      !savings && !loanRepayment && !isLivingExpense(transaction)
                    const displayName =
                      transaction.merchant?.trim() ||
                      transaction.memo?.trim() ||
                      (savings ? '저축' : loanRepayment ? '대출상환' : category.label)
                    const hasDifferentMemo =
                      Boolean(transaction.memo?.trim() &&
                      transaction.memo.trim() !== displayName)
                    const card = transaction.cardId
                      ? state.cards.find((item) => item.id === transaction.cardId)
                      : undefined
                    const rule = card
                      ? benefitRuleForTransaction(card, transaction)
                      : null
                    const minAmount = rule?.minTransactionAmount
                    const benefitExclusionFull =
                      !transaction.excluded &&
                      minAmount !== undefined &&
                      transaction.amount < minAmount
                        ? `혜택 제외 · ${wonShort(minAmount)} 미만`
                        : null
                    const benefitExclusionShort =
                      !transaction.excluded &&
                      minAmount !== undefined &&
                      transaction.amount < minAmount
                        ? `${wonShort(minAmount)} 미만`
                        : null
                    return (
                      <li key={transaction.id}>
                        <button
                          type="button"
                          className="tx"
                          onClick={() => onEdit(transaction)}
                        >
                          <span
                            className="tx__icon"
                            style={{ background: `${category.color}18` }}
                          >
                            {category.emoji}
                          </span>
                          <span className="tx__main">
                            <span className="tx__merchant">
                              <span className="tx__merchant-name">
                                {displayName}
                              </span>
                              <span className="tx__badges">
                                {transaction.source === 'seed' && (
                                  <Badge tone="warn">테스트</Badge>
                                )}
                                {savings ? (
                                  <Badge tone="success">저축</Badge>
                                ) : loanRepayment ? (
                                  <Badge tone="neutral">대출상환</Badge>
                                ) : isExcluded ? (
                                  <Badge tone="accent">
                                    <span className="badge__full">
                                      지출 제외 · 실적 인정
                                    </span>
                                    <span className="badge__compact">
                                      실적용
                                    </span>
                                  </Badge>
                                ) : (
                                  transaction.excluded && (
                                    <Badge tone="neutral">실적 제외</Badge>
                                  )
                                )}
                                {benefitExclusionFull && (
                                  <Badge tone="warn">
                                    <span className="badge__full">
                                      {benefitExclusionFull}
                                    </span>
                                    <span className="badge__compact">
                                      {benefitExclusionShort}
                                    </span>
                                  </Badge>
                                )}
                              </span>
                            </span>
                            <span className="tx__meta">
                              {savings
                                ? '저축 · 계좌'
                                : loanRepayment
                                  ? `${transaction.categoryMinor || '대출상환'} · ${paymentMethodLabel(transaction)}`
                                  : `${category.label} · ${paymentMethodLabel(transaction)}`}
                              {hasDifferentMemo ? ` · ${transaction.memo}` : ''}
                            </span>
                          </span>
                          <span
                            className={`tx__amount${
                              savings
                                ? ' tx__amount--savings'
                                : isExcluded || loanRepayment
                                  ? ' tx__amount--excluded'
                                  : ''
                            }`}
                          >
                            {savings ? '+' : ''}
                            {won(transaction.amount)}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
})
