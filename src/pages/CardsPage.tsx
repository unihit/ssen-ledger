import { memo, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { CardEditModal } from '../components/CardEditModal'
import { FilterDropdown } from '../components/FilterDropdown'
import { Icon } from '../components/Icon'
import { Badge, EmptyState, Progress } from '../components/ui'
import { RECOMMENDER_CATEGORIES, categoryOf } from '../data/categories'
import {
  computeCardMonth,
  merchantChipsForCategory,
  merchantOpportunitiesForCategory,
  recommendCards,
  sortCards,
  type RecommendPaymentMode,
} from '../lib/benefits'
import { ratePercent, won, wonShort } from '../lib/format'
import { useApp } from '../store'
import type { Card, CardSortMode, CategoryId, TransactionDraft } from '../types'

export const CardsPage = memo(function CardsPage({
  active = true,
  onQuickAdd,
}: {
  active?: boolean
  onQuickAdd?: (draft: TransactionDraft) => void
}) {
  const { state, month, toggleCard, toggleFavoriteCard, setCardSortMode } = useApp()
  const [recCategory, setRecCategory] = useState<CategoryId>('food')
  const [recPaymentMode, setRecPaymentMode] = useState<RecommendPaymentMode>('auto')
  const [recAmount, setRecAmount] = useState('30000')
  const [recMerchant, setRecMerchant] = useState('')
  const [showAllRecs, setShowAllRecs] = useState(false)
  const [openDropdown, setOpenDropdown] = useState<'category' | 'payment' | null>(
    null,
  )
  const [editor, setEditor] = useState<{ card?: Card } | null>(null)

  const categoryOptions = useMemo(
    () =>
      RECOMMENDER_CATEGORIES.map((category) => ({
        value: category.id,
        label: category.label,
        emoji: category.emoji,
      })),
    [],
  )
  const paymentOptions = useMemo(
    () => [
      { value: 'auto', label: '최적 결제방식 자동 추천', emoji: '✨' },
      { value: 'card', label: '일반 카드 결제만', emoji: '💳' },
      { value: 'simplepay', label: '간편결제(페이)만', emoji: '⚡' },
    ],
    [],
  )

  const sortMode: CardSortMode = state.settings.cardSortMode ?? 'requirement'
  const favoriteCardIds = state.settings.favoriteCardIds ?? []

  const sortedCards = useMemo(
    () =>
      sortCards(state.cards, state.transactions, month, {
        mode: sortMode,
        favoriteCardIds,
      }),
    [state.cards, state.transactions, month, sortMode, favoriteCardIds],
  )

  const numericAmount = Number(recAmount.replace(/[^\d]/g, '')) || 0
  const merchantChips = useMemo(
    () => merchantChipsForCategory(state.cards, recCategory),
    [state.cards, recCategory],
  )
  const recommendations = useMemo(
    () =>
      recommendCards(state.cards, state.transactions, month, {
        categoryId: recCategory,
        amount: numericAmount,
        merchant: recMerchant.trim() || undefined,
        paymentMode: recPaymentMode,
      }),
    [
      state.cards,
      state.transactions,
      month,
      recCategory,
      numericAmount,
      recMerchant,
      recPaymentMode,
    ],
  )

  const bestGeneralGain = recommendations[0]?.gain ?? 0
  const merchantOpportunities = useMemo(
    () =>
      recMerchant.trim() || numericAmount <= 0
        ? []
        : merchantOpportunitiesForCategory(
            state.cards,
            state.transactions,
            month,
            {
              categoryId: recCategory,
              amount: numericAmount,
              paymentMode: recPaymentMode,
            },
            bestGeneralGain,
          ),
    [
      state.cards,
      state.transactions,
      month,
      recCategory,
      numericAmount,
      recMerchant,
      recPaymentMode,
      bestGeneralGain,
    ],
  )

  const visibleRecommendations = showAllRecs
    ? recommendations
    : recommendations.slice(0, 3)

  const handleCategoryChange = (categoryId: CategoryId) => {
    setRecCategory(categoryId)
    setRecMerchant('')
    setShowAllRecs(false)
  }

  return (
    <div className="page">
      <header className="page-head page-head--cards">
        <div>
          <p className="page-head__eyebrow">CARDS</p>
          <h1>카드</h1>
        </div>
        <div className="page-head__actions">
          <button
            type="button"
            className="btn btn--primary page-head__add-btn"
            onClick={() => setEditor({})}
          >
            <Icon name="plus" size={18} />
            카드 등록
          </button>
        </div>
      </header>

      <section className="panel recommender">
        <header className="panel__head">
          <div>
            <h2>
              <Icon name="sparkles" size={19} /> 결제 전, 가장 쎈 카드
            </h2>
            <p>실적·남은 한도·가맹점 조건까지 계산해서 추천해요</p>
          </div>
        </header>

        <div className="recommender__form">
          <FilterDropdown
            label="결제 카테고리"
            value={recCategory}
            allValue={recCategory}
            options={categoryOptions}
            columns={2}
            open={openDropdown === 'category'}
            onOpenChange={(next) => setOpenDropdown(next ? 'category' : null)}
            onChange={(val) => handleCategoryChange(val as CategoryId)}
          />
          <FilterDropdown
            label="결제 방식"
            value={recPaymentMode}
            allValue="auto"
            options={paymentOptions}
            columns={1}
            open={openDropdown === 'payment'}
            onOpenChange={(next) => setOpenDropdown(next ? 'payment' : null)}
            onChange={(val) => setRecPaymentMode(val as RecommendPaymentMode)}
          />
          <div className="amount-input amount-input--compact">
            <input
              inputMode="numeric"
              value={numericAmount ? numericAmount.toLocaleString('ko-KR') : ''}
              onChange={(event) =>
                setRecAmount(event.target.value.replace(/[^\d]/g, '').slice(0, 10))
              }
              aria-label="결제 예정 금액"
              placeholder="0"
            />
            <span>원</span>
          </div>
        </div>

        <div className="recommender__merchants">
          <span className="recommender__merchants-label">사용처</span>
          <div className="recommender__merchant-chips">
            <button
              type="button"
              className={`chip${recMerchant === '' ? ' is-active' : ''}`}
              onClick={() => setRecMerchant('')}
            >
              전체 · 일반 가맹점
            </button>
            {merchantChips.map((chip) => (
              <button
                key={chip}
                type="button"
                className={`chip${recMerchant === chip ? ' is-active' : ''}`}
                onClick={() => setRecMerchant(chip)}
              >
                {chip}
              </button>
            ))}
          </div>
          <div className="recommender__merchant-input">
            <input
              type="text"
              value={recMerchant}
              onChange={(event) => setRecMerchant(event.target.value)}
              placeholder="직접 입력 (예: 스타벅스, 쿠팡)"
              aria-label="결제 사용처 직접 입력"
            />
            {recMerchant && (
              <button
                type="button"
                className="search__clear"
                onClick={() => setRecMerchant('')}
                aria-label="사용처 초기화"
              >
                <Icon name="close" size={12} />
              </button>
            )}
          </div>
        </div>

        {numericAmount > 0 && recommendations.length > 0 ? (
          <>
            <ol className="rec-list">
              {visibleRecommendations.map((recommendation, index) => (
                <li
                  className={`rec-row${index === 0 ? ' is-best' : ''}`}
                  key={recommendation.card.id}
                >
                  <span className="rec-row__rank">{index + 1}</span>
                  <span
                    className="rec-row__dot"
                    style={{
                      background: `linear-gradient(135deg, ${recommendation.card.colorFrom}, ${recommendation.card.colorTo})`,
                    }}
                  />
                  <div className="rec-row__main">
                    <strong>
                      <span>{recommendation.card.name}</span>
                      <span className="rec-row__badges">
                        {index === 0 && recommendation.gain > 0 && (
                          <Badge tone="accent">1순위</Badge>
                        )}
                        {recommendation.strategyBadge && (
                          <Badge tone={recommendation.strategyBadge.tone}>
                            {recommendation.strategyBadge.label}
                          </Badge>
                        )}
                      </span>
                    </strong>
                    <p>{recommendation.reason}</p>
                    {recommendation.detailNote && (
                      <small className="rec-row__detail">{recommendation.detailNote}</small>
                    )}
                  </div>
                  <div className="rec-row__side">
                    <span className="rec-row__gain">
                      {recommendation.gain > 0 ? `+${won(recommendation.gain)}` : '0원'}
                    </span>
                    {onQuickAdd && (
                      <button
                        type="button"
                        className="btn btn--tiny btn--ghost"
                        onClick={() =>
                          onQuickAdd({
                            categoryId: recCategory,
                            amount: numericAmount,
                            merchant: recMerchant.trim() || undefined,
                            cardId: recommendation.card.id,
                            paymentMethod: recommendation.recommendedPaymentMethod,
                          })
                        }
                      >
                        기록
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ol>

            {recommendations.length > 3 && (
              <button
                type="button"
                className="btn btn--ghost btn--sm recommender__more-btn"
                onClick={() => setShowAllRecs((prev) => !prev)}
              >
                {showAllRecs
                  ? '상위 3장만 보기'
                  : `전체 카드 비교 보기 (${recommendations.length}장)`}
              </button>
            )}

            {recMerchant.trim() === '' && merchantOpportunities.length > 0 && (
              <div className="recommender__opportunity">
                <p>💡 특정 가맹점 결제인가요? 선택하면 더 큰 혜택을 비교해요</p>
                <div className="recommender__opportunity-chips">
                  {merchantOpportunities.slice(0, 6).map((opp) => (
                    <button
                      key={opp.merchant}
                      type="button"
                      className="chip"
                      onClick={() => setRecMerchant(opp.merchant)}
                    >
                      <span>{opp.merchant}</span>
                      <strong>
                        {opp.cardName} +{won(opp.gain)}
                      </strong>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <p className="recommender__hint">
            {numericAmount > 0
              ? '사용 중인 카드가 없어요. 카드를 등록하거나 숨긴 카드를 다시 사용해 주세요.'
              : '금액을 입력하면 카드별 예상 혜택을 비교해드려요.'}
          </p>
        )}

        <p className="panel__note">
          <Icon name="sparkles" size={14} />
          전월 실적이 기준을 넘어야 이번 달 혜택이 적용돼요. 조건은 아래 카드에서 직접 수정할 수
          있어요.
        </p>
      </section>

      {state.cards.length === 0 ? (
        <section className="panel">
          <EmptyState
            emoji="💳"
            title="등록된 카드가 없어요"
            body="카드 등록 버튼으로 내 카드를 추가하고 혜택 조건을 설정해 보세요."
          />
        </section>
      ) : (
        <>
          <div className="card-sort-bar">
            <div className="card-sort-bar__tabs" role="tablist" aria-label="카드 정렬 순서">
              <button
                type="button"
                className={`sort-tab${sortMode === 'requirement' ? ' is-active' : ''}`}
                onClick={() => setCardSortMode('requirement')}
                role="tab"
                aria-selected={sortMode === 'requirement'}
              >
                <Icon name="sparkles" size={13} />
                <span>실적 임박순</span>
              </button>
              <button
                type="button"
                className={`sort-tab${sortMode === 'spend' ? ' is-active' : ''}`}
                onClick={() => setCardSortMode('spend')}
                role="tab"
                aria-selected={sortMode === 'spend'}
              >
                <Icon name="card" size={13} />
                <span>결제 많은 순</span>
              </button>
            </div>
            <div className="card-sort-bar__info">
              {favoriteCardIds.length > 0 && (
                <span className="card-sort-bar__fav-count">
                  ⭐ 즐겨찾기 {favoriteCardIds.length}장
                </span>
              )}
              <span>총 {state.cards.length}장</span>
            </div>
          </div>

          <div className="cards-grid">
            {sortedCards.map((card) => {
          const cardMonth = computeCardMonth(card, state.transactions, month)
          const usageMap = new Map(cardMonth.rows.map((row) => [row.rule.id, row]))
          const target = card.minSpendForBenefits
          const met = cardMonth.toRequirement <= 0
          const tier = cardMonth.performanceTier
          const tierRate = tier && tier.minSpend > 0 ? tier.monthlyTotalCap / tier.minSpend : null

          const cardEvent = card.event
          const eventTransactions = cardEvent
            ? state.transactions.filter(
                (t) =>
                  t.cardId === card.id &&
                  t.date >= '2026-11-01' &&
                  t.date <= cardEvent.deadline &&
                  !t.excluded &&
                  t.amount > 0,
              )
            : []
          const eventTotalSpend = eventTransactions.reduce(
            (sum, t) => sum + t.amount,
            0,
          )
          const minSimplePay = cardEvent?.minSimplePayAmount ?? 10_000
          const hasSimplePayMet = cardEvent?.requireSimplePay
            ? eventTransactions.some(
                (t) => t.paymentMethod === '간편결제' && t.amount >= minSimplePay,
              )
            : true
          const eventAmountMet = cardEvent
            ? eventTotalSpend >= cardEvent.targetAmount
            : false
          const eventAllMet = eventAmountMet && hasSimplePayMet
          const isFavorite = favoriteCardIds.includes(card.id)

          return (
            <article
              className={`panel card-panel${card.active ? '' : ' is-inactive'}`}
              key={card.id}
            >
              <div
                className="card-visual"
                style={{
                  background: `linear-gradient(135deg, ${card.colorFrom}, ${card.colorTo})`,
                }}
              >
                <div className="card-visual__top">
                  <span>{card.issuer}</span>
                  <div className="card-visual__actions">
                    <span>{card.kind === 'check' ? 'CHECK' : 'CREDIT'}</span>
                    <button
                      type="button"
                      className={`card-visual__fav-btn${isFavorite ? ' is-active' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        toggleFavoriteCard(card.id)
                      }}
                      aria-label={isFavorite ? '즐겨찾기 해제' : '즐겨찾기 고정'}
                      title={isFavorite ? '즐겨찾기 해제' : '즐겨찾기 고정'}
                    >
                      <Icon
                        name={isFavorite ? 'starFilled' : 'star'}
                        size={16}
                      />
                    </button>
                  </div>
                </div>
                <span className="card-visual__name">{card.name}</span>
                <div className="card-visual__bottom">
                  <span>•••• 2026</span>
                  <span>{card.active ? '사용 중' : '숨김'}</span>
                </div>
                {!card.active && <span className="card-visual__off">사용 안 함</span>}
              </div>

              <div className="card-panel__body">
                <div className="card-panel__status">
                  {isFavorite && (
                    <Badge tone="accent">⭐ 즐겨찾기</Badge>
                  )}
                  <Badge
                    tone={
                      cardMonth.inGracePeriod
                        ? 'accent'
                        : cardMonth.performanceMet
                          ? 'success'
                          : 'warn'
                    }
                  >
                    {cardMonth.inGracePeriod
                      ? '실적 유예 중 (11~12월)'
                      : cardMonth.performanceMet
                        ? '전월 실적 충족'
                        : '전월 실적 미달'}
                  </Badge>
                  <span>
                    {cardMonth.inGracePeriod
                      ? `전월 ${won(cardMonth.prevSpend)} · 유예로 ${won(card.minSpendForBenefits)} 구간 적용`
                      : `전월 ${won(cardMonth.prevSpend)}${
                          cardMonth.performanceTier
                            ? ` · ${won(cardMonth.performanceTier.minSpend)} 이상 구간`
                            : ''
                        }`}
                  </span>
                </div>

                <div className="metrics">
                  <div>
                    <span>이번 달 결제</span>
                    <strong>{won(cardMonth.spend)}</strong>
                  </div>
                  <div>
                    <span>받은 혜택</span>
                    <strong className="accent">{won(cardMonth.totalBenefit)}</strong>
                  </div>
                  <div>
                    <span>실질 혜택률</span>
                    <strong>{ratePercent(cardMonth.effectiveRate)}</strong>
                  </div>
                </div>

                {tier && tierRate !== null && (
                  <p
                    className="card-panel__tier-note"
                    title="전월 실적 구간의 기준 금액을 혜택 대상 결제로 채웠을 때의 실질 혜택률(피킹률)이에요. 실제 혜택률은 이번 달 결제와 한도에 따라 달라집니다."
                  >
                    이 구간 통합 한도 {won(tier.monthlyTotalCap)} ·{' '}
                    <strong>구간 기준 {ratePercent(tierRate)}</strong>
                  </p>
                )}

                {cardEvent && (
                  <div
                    className={`card-panel__event${eventAllMet ? ' is-complete' : ''}`}
                  >
                    <div className="card-panel__row">
                      <strong>
                        🎁 {cardEvent.title}{' '}
                        <small>(~{cardEvent.deadline.slice(5).replace('-', '/')}까지)</small>
                      </strong>
                      <span>
                        {won(eventTotalSpend)} / {won(cardEvent.targetAmount)}
                      </span>
                    </div>
                    <Progress
                      value={eventTotalSpend}
                      max={cardEvent.targetAmount || 1}
                      tone={eventAllMet ? 'success' : 'accent'}
                      thin
                    />
                    <div className="card-panel__event-meta">
                      <span>
                        {eventAmountMet
                          ? `🎉 금액 조건 달성 (${cardEvent.reward ?? '혜택 예정'})`
                          : `남은 금액: ${won(Math.max(0, cardEvent.targetAmount - eventTotalSpend))}`}
                      </span>
                      {cardEvent.requireSimplePay && (
                        <span
                          className={`card-panel__event-tag${
                            hasSimplePayMet ? ' is-met' : ' is-pending'
                          }`}
                        >
                          {hasSimplePayMet
                            ? `✅ 간편결제 ${wonShort(minSimplePay)} 이상 충족`
                            : `⚠️ 간편결제 ${wonShort(minSimplePay)} 이상 1건 필요`}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <div className="card-panel__block">
                  <div className="card-panel__row">
                    <span>
                      {target === 0
                        ? '실적 조건 없음'
                        : met
                          ? '다음 달 혜택 기준 충족'
                          : `다음 달 혜택까지 ${won(cardMonth.toRequirement)}`}
                    </span>
                    <span>
                      {won(cardMonth.spend)} / {target === 0 ? '-' : won(target)}
                    </span>
                  </div>
                  <Progress
                    value={cardMonth.spend}
                    max={target || 1}
                    tone={met ? 'success' : 'warn'}
                    thin
                  />
                </div>

                <div className="card-panel__block">
                  <div className="card-panel__row">
                    <span>이번 달 혜택 사용</span>
                    <span>
                      {won(cardMonth.totalBenefit)} / {won(cardMonth.totalCap)}
                    </span>
                  </div>
                  <Progress
                    value={cardMonth.totalBenefit}
                    max={cardMonth.totalCap}
                    tone="accent"
                    thin
                  />
                </div>

                <ul className="rule-list">
                  {card.benefits.map((rule) => {
                    const usage = usageMap.get(rule.id)
                    const category = categoryOf(rule.categoryId)
                    const condition = [
                      ...(rule.merchants?.length
                        ? [
                            `${rule.merchants.slice(0, 3).join('·')}${
                              rule.merchants.length > 3 ? ' 등' : ''
                            } 전용`,
                          ]
                        : []),
                      ...(rule.paymentMethods ?? [])
                        .filter((method) => method !== category.label)
                        .map((method) => `결제수단 ${method}`),
                      ...(rule.minTransactionAmount
                        ? [`건당 ${wonShort(rule.minTransactionAmount)} 이상`]
                        : []),
                      ...(rule.maxBenefitPerTx
                        ? [`건당 최대 ${wonShort(rule.maxBenefitPerTx)}`]
                        : []),
                    ].join(' · ')
                    return (
                      <li key={rule.id} title={rule.note || undefined}>
                        <span className="rule-list__cat">
                          <span className="rule-list__label">
                            {category.emoji} {category.label}
                          </span>
                          {condition && (
                            <small className="rule-list__condition">{condition}</small>
                          )}
                        </span>
                        <span className="rule-list__rate">
                          {rule.fixedBenefit ? won(rule.fixedBenefit) : ratePercent(rule.rate)}
                        </span>
                        <span className="rule-list__cap">
                          {usage ? `${won(usage.applied)} / ` : ''}
                          {won(rule.monthlyCap)}
                        </span>
                      </li>
                    )
                  })}
                </ul>

                <div className="card-panel__actions">
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => setEditor({ card })}
                  >
                    카드 수정
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => toggleCard(card.id)}
                  >
                    {card.active ? '이 카드 숨기기' : '다시 사용하기'}
                  </button>
                </div>
              </div>
            </article>
          )
        })}
          </div>
        </>
      )}

      <p className="panel__note panel__note--standalone">
        <Icon name="sparkles" size={14} />
        기본 카드 5장은 실제 보유 카드 기준으로 입력했어요. 혜택은 2026-10 공개 자료를
        앱의 카테고리·한도 모델에 맞게 근사한 값이라 가맹점별 실제 조건과 다를 수 있어요.
        MG+ S 하나카드·KB국민 나라사랑체크카드·SKT 우리카드는 신규 발급이 중단된 상품이며,
        기존 보유 카드 약관을 기준으로 했어요. 자세한 조건은 카드 수정 화면의 메모와 카드사
        최신 약관을 확인해 주세요.
      </p>

      {editor && (
        <CardEditModal
          key={editor.card?.id ?? 'new-card'}
          card={editor.card}
          onClose={() => setEditor(null)}
        />
      )}

      {active &&
        createPortal(
          <button
            type="button"
            className="fab"
            onClick={() => setEditor({})}
            aria-label="카드 등록"
          >
            <Icon name="plus" size={26} />
          </button>,
          document.body,
        )}
    </div>
  )
})
