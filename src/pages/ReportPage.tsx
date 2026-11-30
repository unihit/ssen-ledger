import { memo, useMemo, useState } from 'react'
import { CategoryLegend, Donut, TrendChart } from '../components/charts'
import { Icon } from '../components/Icon'
import { Badge, MonthPicker } from '../components/ui'
import { categoryOf } from '../data/categories'
import { buildInsights, categorySlices, totalSpend } from '../lib/analytics'
import { computeCardMonth, type CardMonth } from '../lib/benefits'
import { lastNMonths, shiftMonth } from '../lib/date'
import { ratePercent, signedWon, won } from '../lib/format'
import { useApp } from '../store'
import type { Card } from '../types'

type CardReportSortMode = 'benefit' | 'rate' | 'spend' | 'performance'
type ComparisonSortMode = 'current' | 'increase' | 'decrease' | 'delta' | 'prev'

const CARD_SORT_STORAGE_KEY = 'ssen-ledger-report-card-sort'
const COMPARISON_SORT_STORAGE_KEY = 'ssen-ledger-report-comparison-sort'

const CARD_SORT_OPTIONS: { id: CardReportSortMode; label: string }[] = [
  { id: 'benefit', label: '혜택순' },
  { id: 'rate', label: '혜택률순' },
  { id: 'spend', label: '결제순' },
  { id: 'performance', label: '실적순' },
]

const COMPARISON_SORT_OPTIONS: { id: ComparisonSortMode; label: string }[] = [
  { id: 'current', label: '이번 달순' },
  { id: 'increase', label: '증가 큰 순' },
  { id: 'decrease', label: '절약 큰 순' },
  { id: 'delta', label: '변동폭순' },
  { id: 'prev', label: '지난달순' },
]

function readSortPreference<T extends string>(
  key: string,
  allowed: readonly { id: T }[],
  fallback: T,
): T {
  try {
    const saved = localStorage.getItem(key)
    if (saved && allowed.some((option) => option.id === saved)) {
      return saved as T
    }
  } catch {
    // 저장소 접근 불가 시 기본 정렬 사용
  }
  return fallback
}

function writeSortPreference(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // 저장소 접근 불가 시 무시
  }
}

function cardPerformanceRank(row: { card: Card; summary: CardMonth }): number {
  if (row.card.minSpendForBenefits === 0) return 3
  if (row.summary.inGracePeriod) return 1
  if (row.summary.performanceMet) return 2
  return 0
}

export const ReportPage = memo(function ReportPage() {
  const { state, month, setMonth } = useApp()
  const prevMonth = shiftMonth(month, -1)
  const [cardSort, setCardSort] = useState<CardReportSortMode>(() =>
    readSortPreference(CARD_SORT_STORAGE_KEY, CARD_SORT_OPTIONS, 'benefit'),
  )
  const [comparisonSort, setComparisonSort] = useState<ComparisonSortMode>(() =>
    readSortPreference(
      COMPARISON_SORT_STORAGE_KEY,
      COMPARISON_SORT_OPTIONS,
      'current',
    ),
  )

  const handleCardSortChange = (next: CardReportSortMode) => {
    setCardSort(next)
    writeSortPreference(CARD_SORT_STORAGE_KEY, next)
  }

  const handleComparisonSortChange = (next: ComparisonSortMode) => {
    setComparisonSort(next)
    writeSortPreference(COMPARISON_SORT_STORAGE_KEY, next)
  }

  const handleComparisonDiffHeaderClick = () => {
    if (comparisonSort === 'increase') handleComparisonSortChange('decrease')
    else if (comparisonSort === 'decrease') handleComparisonSortChange('delta')
    else handleComparisonSortChange('increase')
  }

  const slices = useMemo(
    () => categorySlices(state.transactions, month),
    [state.transactions, month],
  )
  const prevSlices = useMemo(
    () => categorySlices(state.transactions, prevMonth),
    [state.transactions, prevMonth],
  )
  const prevMap = useMemo(
    () => new Map(prevSlices.map((slice) => [slice.category.id, slice.amount])),
    [prevSlices],
  )
  const spend = useMemo(
    () => totalSpend(state.transactions, month),
    [state.transactions, month],
  )
  const prevSpend = useMemo(
    () => totalSpend(state.transactions, prevMonth),
    [state.transactions, prevMonth],
  )
  const insights = useMemo(() => buildInsights(state, month), [state, month])
  const trend = useMemo(
    () =>
      lastNMonths(month, 6).map((target) => ({
        month: target,
        value: totalSpend(state.transactions, target),
      })),
    [state.transactions, month],
  )

  const sortedComparison = useMemo(() => {
    const currentMap = new Map(slices.map((slice) => [slice.category.id, slice.amount]))
    const ids = new Set([...currentMap.keys(), ...prevMap.keys()])
    const rows = [...ids].map((id) => {
      const amount = currentMap.get(id) ?? 0
      const prev = prevMap.get(id) ?? 0
      return {
        category: categoryOf(id),
        amount,
        prev,
        diff: amount - prev,
        rate: prev > 0 ? (amount - prev) / prev : amount > 0 ? 1 : 0,
      }
    })

    return rows.sort((a, b) => {
      switch (comparisonSort) {
        case 'increase':
          return (
            b.diff - a.diff ||
            b.amount - a.amount ||
            a.category.label.localeCompare(b.category.label, 'ko')
          )
        case 'decrease':
          return (
            a.diff - b.diff ||
            b.prev - a.prev ||
            a.category.label.localeCompare(b.category.label, 'ko')
          )
        case 'delta':
          return (
            Math.abs(b.diff) - Math.abs(a.diff) ||
            b.amount - a.amount ||
            a.category.label.localeCompare(b.category.label, 'ko')
          )
        case 'prev':
          return (
            b.prev - a.prev ||
            b.amount - a.amount ||
            a.category.label.localeCompare(b.category.label, 'ko')
          )
        case 'current':
        default:
          return (
            b.amount - a.amount ||
            b.prev - a.prev ||
            a.category.label.localeCompare(b.category.label, 'ko')
          )
      }
    })
  }, [slices, prevSlices, comparisonSort])

  const cardRows = useMemo(
    () =>
      state.cards
        .filter((card) => card.active)
        .map((card) => ({
          card,
          summary: computeCardMonth(card, state.transactions, month),
        })),
    [state.cards, state.transactions, month],
  )
  const sortedCardRows = useMemo(() => {
    return [...cardRows].sort((a, b) => {
      switch (cardSort) {
        case 'rate':
          return (
            b.summary.effectiveRate - a.summary.effectiveRate ||
            b.summary.totalBenefit - a.summary.totalBenefit ||
            b.summary.spend - a.summary.spend ||
            a.card.name.localeCompare(b.card.name, 'ko')
          )
        case 'spend':
          return (
            b.summary.spend - a.summary.spend ||
            b.summary.totalBenefit - a.summary.totalBenefit ||
            a.card.name.localeCompare(b.card.name, 'ko')
          )
        case 'performance':
          return (
            cardPerformanceRank(a) - cardPerformanceRank(b) ||
            b.summary.spend - a.summary.spend ||
            a.card.name.localeCompare(b.card.name, 'ko')
          )
        case 'benefit':
        default:
          return (
            b.summary.totalBenefit - a.summary.totalBenefit ||
            b.summary.effectiveRate - a.summary.effectiveRate ||
            b.summary.spend - a.summary.spend ||
            a.card.name.localeCompare(b.card.name, 'ko')
          )
      }
    })
  }, [cardRows, cardSort])
  const totalBenefit = cardRows.reduce((sum, row) => sum + row.summary.totalBenefit, 0)
  const bestCard = [...cardRows].sort(
    (a, b) => b.summary.totalBenefit - a.summary.totalBenefit,
  )[0]

  const diff = spend - prevSpend
  const diffRate = prevSpend > 0 ? diff / prevSpend : 0

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="page-head__eyebrow">REPORT</p>
          <h1>리포트</h1>
        </div>
        <div className="page-head__actions">
          <MonthPicker month={month} onChange={setMonth} />
        </div>
      </header>

      <section className="insights">
        {insights.map((insight) => (
          <article className={`insight insight--${insight.tone}`} key={insight.title}>
            <span className="insight__icon">
              <Icon
                name={
                  insight.tone === 'good'
                    ? 'check'
                    : insight.tone === 'danger'
                      ? 'alert'
                      : 'sparkles'
                }
                size={18}
              />
            </span>
            <div>
              <strong>{insight.title}</strong>
              <p>{insight.body}</p>
            </div>
          </article>
        ))}
      </section>

      <section className="panel">
        <header className="panel__head">
          <div>
            <h2>월별 지출 추이</h2>
            <p>최근 6개월</p>
          </div>
          <Badge tone={diff > 0 ? 'danger' : diff < 0 ? 'success' : 'neutral'}>
            전월 대비 {diff === 0 ? '동일' : `${diff > 0 ? '+' : ''}${Math.round(diffRate * 100)}%`}
          </Badge>
        </header>
        <TrendChart data={trend} activeMonth={month} />
      </section>

      <div className="report-grid">
        <section className="panel">
          <header className="panel__head">
            <div>
              <h2>카테고리 비중</h2>
              <p>{won(spend)} 중</p>
            </div>
          </header>
          {slices.length === 0 ? (
            <p className="panel__empty">이번 달 지출이 없어요.</p>
          ) : (
            <div className="donut-wrap">
              <Donut slices={slices} total={spend} label="이번 달 지출" />
              <CategoryLegend slices={slices.slice(0, 8)} />
            </div>
          )}
        </section>

        <section className="panel">
          <header className="panel__head">
            <div>
              <h2>카드 혜택 리포트</h2>
              <p>이번 달 받은 혜택 {won(totalBenefit)}</p>
            </div>
            {bestCard && bestCard.summary.totalBenefit > 0 && (
              <Badge tone="accent">BEST {bestCard.card.name}</Badge>
            )}
          </header>
          <div
            className="report-sort-bar"
            role="tablist"
            aria-label="카드 혜택 리포트 정렬"
          >
            {CARD_SORT_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                role="tab"
                aria-selected={cardSort === option.id}
                className={`report-sort-pill${cardSort === option.id ? ' is-active' : ''}`}
                onClick={() => handleCardSortChange(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>카드</th>
                  <th>
                    <button
                      type="button"
                      className={`table__th-btn${cardSort === 'spend' ? ' is-active' : ''}`}
                      onClick={() => handleCardSortChange('spend')}
                    >
                      결제
                      {cardSort === 'spend' && (
                        <span className="table__sort-mark" aria-hidden="true">
                          ↓
                        </span>
                      )}
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      className={`table__th-btn${cardSort === 'benefit' ? ' is-active' : ''}`}
                      onClick={() => handleCardSortChange('benefit')}
                    >
                      혜택
                      {cardSort === 'benefit' && (
                        <span className="table__sort-mark" aria-hidden="true">
                          ↓
                        </span>
                      )}
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      className={`table__th-btn${cardSort === 'rate' ? ' is-active' : ''}`}
                      onClick={() => handleCardSortChange('rate')}
                    >
                      혜택률
                      {cardSort === 'rate' && (
                        <span className="table__sort-mark" aria-hidden="true">
                          ↓
                        </span>
                      )}
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      className={`table__th-btn${cardSort === 'performance' ? ' is-active' : ''}`}
                      onClick={() => handleCardSortChange('performance')}
                    >
                      실적
                      {cardSort === 'performance' && (
                        <span className="table__sort-mark" aria-hidden="true">
                          ↓
                        </span>
                      )}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedCardRows.map(({ card, summary }) => (
                  <tr key={card.id}>
                    <td>
                      <span
                        className="table__dot"
                        style={{
                          background: `linear-gradient(135deg, ${card.colorFrom}, ${card.colorTo})`,
                        }}
                      />
                      {card.name}
                    </td>
                    <td>{won(summary.spend)}</td>
                    <td className="table__accent">{won(summary.totalBenefit)}</td>
                    <td>{ratePercent(summary.effectiveRate)}</td>
                    <td>
                      {card.minSpendForBenefits === 0 ? (
                        <span className="table__muted">조건 없음</span>
                      ) : summary.inGracePeriod ? (
                        <span className="table__accent">유예 중</span>
                      ) : summary.performanceMet ? (
                        <span className="table__good">충족</span>
                      ) : (
                        <span className="table__warn">미달</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="panel__note">
            <Icon name="sparkles" size={14} />한도가 큰 카드라도 내 소비 카테고리와 맞아야 혜택이
            커져요.
          </p>
        </section>
      </div>

      <section className="panel">
        <header className="panel__head">
          <div>
            <h2>카테고리별 전월 비교</h2>
            <p>
              {prevMonth.slice(5)}월 {won(prevSpend)} → {month.slice(5)}월 {won(spend)}
            </p>
          </div>
          <span className={`panel__diff${diff > 0 ? ' is-up' : ' is-down'}`}>
            {signedWon(diff)}
          </span>
        </header>
        <div
          className="report-sort-bar"
          role="tablist"
          aria-label="카테고리별 전월 비교 정렬"
        >
          {COMPARISON_SORT_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="tab"
              aria-selected={comparisonSort === option.id}
              className={`report-sort-pill${comparisonSort === option.id ? ' is-active' : ''}`}
              onClick={() => handleComparisonSortChange(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>카테고리</th>
                <th>
                  <button
                    type="button"
                    className={`table__th-btn${comparisonSort === 'current' ? ' is-active' : ''}`}
                    onClick={() => handleComparisonSortChange('current')}
                  >
                    이번 달
                    {comparisonSort === 'current' && (
                      <span className="table__sort-mark" aria-hidden="true">
                        ↓
                      </span>
                    )}
                  </button>
                </th>
                <th>
                  <button
                    type="button"
                    className={`table__th-btn${comparisonSort === 'prev' ? ' is-active' : ''}`}
                    onClick={() => handleComparisonSortChange('prev')}
                  >
                    지난달
                    {comparisonSort === 'prev' && (
                      <span className="table__sort-mark" aria-hidden="true">
                        ↓
                      </span>
                    )}
                  </button>
                </th>
                <th>
                  <button
                    type="button"
                    className={`table__th-btn${
                      comparisonSort === 'increase' ||
                      comparisonSort === 'decrease' ||
                      comparisonSort === 'delta'
                        ? ' is-active'
                        : ''
                    }`}
                    onClick={handleComparisonDiffHeaderClick}
                  >
                    증감
                    {(comparisonSort === 'increase' ||
                      comparisonSort === 'decrease' ||
                      comparisonSort === 'delta') && (
                      <span className="table__sort-mark" aria-hidden="true">
                        {comparisonSort === 'decrease' ? '↑' : '↓'}
                      </span>
                    )}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedComparison.map((row) => (
                <tr key={row.category.id}>
                  <td>
                    <span className="table__emoji">{row.category.emoji}</span>
                    {row.category.label}
                  </td>
                  <td>{won(row.amount)}</td>
                  <td className="table__muted">{won(row.prev)}</td>
                  <td>
                    {row.diff === 0 ? (
                      <span className="table__muted">-</span>
                    ) : (
                      <span className={row.diff > 0 ? 'table__warn' : 'table__good'}>
                        {row.diff > 0 ? (
                          <Icon name="up" size={13} />
                        ) : (
                          <Icon name="down" size={13} />
                        )}
                        {signedWon(row.diff)}
                        {row.prev > 0 && ` (${Math.round(Math.abs(row.rate) * 100)}%)`}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
})
