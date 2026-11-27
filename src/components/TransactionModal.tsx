import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { CATEGORIES, isSavingsCategory } from '../data/categories'
import {
  CARD_PAYMENT_METHODS,
  CASH_PAYMENT_METHODS,
  PAYMENT_METHOD_EMOJI,
  defaultPaymentMethodForCard,
  paymentMethodOptions,
} from '../data/paymentMethods'
import { isExcludedFromSpend, isLoanRepayment } from '../lib/analytics'
import { computeCardMonth, recommendCards, sortCards } from '../lib/benefits'
import { findManualDuplicates } from '../lib/duplicates'
import {
  fixedExpenseDueDate,
  fixedExpenseMerchantMatches,
} from '../lib/fixedExpenses'
import { todayISO } from '../lib/date'
import { won } from '../lib/format'
import { SAVINGS_SHEET } from '../lib/savings'
import { useApp } from '../store'
import type { CategoryId, FixedExpense, Transaction, TransactionDraft } from '../types'
import { Icon } from './Icon'
import { Modal } from './ui'

function defaultDateFor(month: string): string {
  const today = todayISO()
  if (today.startsWith(month)) return today
  return `${month}-15`
}

export function TransactionModal({
  initial,
  fixedExpense,
  candidates = [],
  draft,
  month,
  onClose,
}: {
  initial?: Transaction
  fixedExpense?: FixedExpense
  candidates?: Transaction[]
  draft?: TransactionDraft
  month: string
  onClose: () => void
}) {
  const {
    state,
    addTransaction,
    updateTransaction,
    applyFixedExpense,
    deleteTransaction,
    setMonth,
  } = useApp()
  const startingCategoryId =
    initial?.categoryId ?? fixedExpense?.categoryId ?? draft?.categoryId ?? 'food'
  const startingSavings = isSavingsCategory(startingCategoryId)
  const startingLoanRepayment = Boolean(initial && isLoanRepayment(initial))
  const [amount, setAmount] = useState(
    initial
      ? String(initial.amount)
      : fixedExpense
        ? String(fixedExpense.amount)
        : draft?.amount
          ? String(draft.amount)
          : '',
  )
  const [merchant, setMerchant] = useState(
    initial?.merchant ?? fixedExpense?.name ?? draft?.merchant ?? '',
  )
  const [date, setDate] = useState(
    initial?.date ??
      (fixedExpense
        ? fixedExpenseDueDate(fixedExpense, month)
        : defaultDateFor(month)),
  )
  const [categoryId, setCategoryId] = useState<CategoryId>(startingCategoryId)
  const [cardId, setCardId] = useState<string | null>(
    initial?.cardId ?? fixedExpense?.cardId ?? draft?.cardId ?? null,
  )
  const selectedCard = state.cards.find((card) => card.id === cardId)
  const favoriteCardIds = useMemo(
    () => state.settings.favoriteCardIds ?? [],
    [state.settings.favoriteCardIds],
  )
  const sortMode = state.settings.cardSortMode ?? 'requirement'
  const sortedCards = useMemo(
    () =>
      sortCards(state.cards, state.transactions, month, {
        mode: sortMode,
        favoriteCardIds,
      }),
    [state.cards, state.transactions, month, sortMode, favoriteCardIds],
  )
  const [paymentMethod, setPaymentMethod] = useState<string>(() => {
    if (initial?.paymentMethod) return initial.paymentMethod
    if (fixedExpense?.paymentMethod) return fixedExpense.paymentMethod
    if (startingSavings) return '계좌이체'
    if (draft?.paymentMethod) return draft.paymentMethod
    const initCard = state.cards.find(
      (c) => c.id === (initial?.cardId ?? fixedExpense?.cardId ?? draft?.cardId),
    )
    return initCard ? defaultPaymentMethodForCard(initCard.kind) : '계좌이체'
  })
  const [memo, setMemo] = useState(initial?.memo ?? fixedExpense?.memo ?? '')
  const [sameDayCashout, setSameDayCashout] = useState(() => {
    if (initial) {
      return Boolean(initial.note && /\[redeemed:true/i.test(initial.note))
    }
    return (
      startingCategoryId === 'giftcard' ||
      /포인트리|리브머니/i.test(fixedExpense?.name ?? draft?.merchant ?? '')
    )
  })
  const [excludeFromSpend, setExcludeFromSpend] = useState(() => {
    if (startingSavings || startingLoanRepayment) return false
    if (initial) {
      if (initial.excludeFromSpend !== undefined) return initial.excludeFromSpend
      if (initial.categoryGroup === '집계 제외') return true
      return isExcludedFromSpend(initial)
    }
    return startingCategoryId === 'giftcard'
  })
  const [excluded, setExcluded] = useState(
    startingSavings
      ? true
      : (initial?.excluded ??
          (fixedExpense ? fixedExpense.categoryMajor !== '생활비' : false)),
  )
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [duplicates, setDuplicates] = useState<Transaction[]>([])
  const [linkCandidateId, setLinkCandidateId] = useState<string | null>(
    candidates[0]?.id ?? null,
  )
  // 같은 날짜·금액 후보가 있으면 기본은 기존 거래에 연결한다. 중복 반영을 막는 기본값이다.
  const [useLinkedCandidate, setUseLinkedCandidate] = useState(
    candidates.length > 0,
  )
  // 새 거래로 반영을 누르면 기존 후보가 지출에 남는다는 것을 한 번 더 확인한다.
  const [confirmNewWithCandidate, setConfirmNewWithCandidate] = useState(false)

  // 날짜·금액·분류를 바꾸면 이전 중복 경고는 더 이상 유효하지 않다.
  useEffect(() => {
    setDuplicates([])
  }, [date, amount, categoryId])

  const numericAmount = Number(amount.replace(/[^\d]/g, '')) || 0
  const savingsCategory = isSavingsCategory(categoryId)
  const categoryLabel =
    CATEGORIES.find((category) => category.id === categoryId)?.label ?? '기타'
  // 같은 월·금액이며 날짜가 같거나 가맹점이 일치하는 거래를 연결 후보로 유지한다.
  const matchingCandidates = candidates.filter(
    (candidate) =>
      candidate.date.slice(0, 7) === date.slice(0, 7) &&
      (candidate.effectiveAmount ?? candidate.amount) === numericAmount &&
      (candidate.date === date ||
        fixedExpenseMerchantMatches(
          merchant.trim() || fixedExpense?.name || '',
          candidate.merchant,
        )),
  )
  const effectiveLinkCandidateId =
    matchingCandidates.find((candidate) => candidate.id === linkCandidateId)?.id ??
    matchingCandidates[0]?.id ??
    null

  useEffect(() => {
    setConfirmNewWithCandidate(false)
  }, [date, amount, categoryId, useLinkedCandidate, matchingCandidates.length])

  // 자동이체·계좌이체·현금은 카드가 아니므로 카드 선택·혜택 계산 대상이 아니다.
  const cardApplicable =
    !savingsCategory &&
    (CARD_PAYMENT_METHODS as readonly string[]).includes(paymentMethod)

  const handleCardChange = (nextCardId: string | null) => {
    setCardId(nextCardId)
    if (nextCardId === null) {
      if (
        (CARD_PAYMENT_METHODS as readonly string[]).includes(paymentMethod) &&
        paymentMethod !== '간편결제'
      ) {
        setPaymentMethod('계좌이체')
      }
    } else {
      const targetCard = state.cards.find((c) => c.id === nextCardId)
      if (paymentMethod === '간편결제') {
        // 간편결제 상태 유지
      } else if (
        (CASH_PAYMENT_METHODS as readonly string[]).includes(paymentMethod)
      ) {
        setPaymentMethod(defaultPaymentMethodForCard(targetCard?.kind))
      } else if (targetCard) {
        setPaymentMethod(defaultPaymentMethodForCard(targetCard.kind))
      }
    }
  }

  const handlePaymentMethodChange = (method: string) => {
    setPaymentMethod(method)
    if (!(CARD_PAYMENT_METHODS as readonly string[]).includes(method)) {
      setCardId(null)
      return
    }
    // 신용/체크가 바뀌면 기존 카드 종류와 맞지 않을 수 있으므로 다시 고르게 한다.
    if (method === '신용카드' && selectedCard?.kind === 'check') {
      setCardId(null)
    } else if (method === '체크카드' && selectedCard?.kind === 'credit') {
      setCardId(null)
    }
  }

  const recommendations = useMemo(
    () =>
      savingsCategory || !cardApplicable
        ? []
        : recommendCards(state.cards, state.transactions, date.slice(0, 7), {
            categoryId,
            amount: numericAmount,
            merchant: merchant.trim() || undefined,
            paymentMode: paymentMethod === '간편결제' ? 'simplepay' : 'auto',
          }),
    [
      state.cards,
      state.transactions,
      date,
      categoryId,
      numericAmount,
      merchant,
      savingsCategory,
      cardApplicable,
      paymentMethod,
    ],
  )

  const best = recommendations[0]
  const selected = recommendations.find((item) => item.card.id === cardId)
  const selectedGain = selected?.gain ?? 0
  const extraGain = best ? Math.max(0, best.gain - selectedGain) : 0
  const bestMatched =
    Boolean(best) &&
    cardId === best.card.id &&
    (best.gain === 0 || paymentMethod === best.recommendedPaymentMethod)

  const handleApplyBest = () => {
    if (!best) return
    setCardId(best.card.id)
    setPaymentMethod(best.recommendedPaymentMethod)
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    await submit()
  }

  const submit = async (confirmDuplicate = false) => {
    if (saving) return
    if (numericAmount <= 0) {
      setError(savingsCategory ? '저축 금액을 입력해 주세요.' : '결제 금액을 입력해 주세요.')
      return
    }
    if (cardApplicable && !cardId && paymentMethod !== '간편결제') {
      setError('결제 카드를 선택하거나 결제수단을 계좌이체·현금으로 바꿔 주세요.')
      return
    }
    const effectiveCardId = savingsCategory ? null : cardId
    const effectivePaymentMethod = savingsCategory
      ? '계좌이체'
      : paymentMethod
    const effectiveExcluded = savingsCategory
      ? true
      : excludeFromSpend
        ? false
        : excluded
    const effectiveExcludeFromSpend = savingsCategory ? false : (sameDayCashout || excludeFromSpend)
    const effectiveMerchant =
      merchant.trim() || (savingsCategory ? '저축' : `${categoryLabel} 결제`)
    const categoryGroup = effectiveExcludeFromSpend
      ? '집계 제외'
      : initial?.categoryGroup === '집계 제외'
        ? '생활비'
        : (initial?.categoryGroup ?? (fixedExpense ? fixedExpense.categoryGroup : '생활비'))
    const categoryMinor =
      categoryId === 'giftcard' || /문화상품권|포인트리|리브머니/i.test(effectiveMerchant)
        ? '상품권'
        : categoryId === 'insurance'
          ? '보험료'
          : categoryId === 'game'
            ? '게임'
            : initial && categoryId !== initial.categoryId
              ? undefined
              : (initial?.categoryMinor ?? (fixedExpense ? fixedExpense.categoryMinor : undefined))

    let effectiveNote = initial?.note ?? ''
    const isGiftcardOrPointree =
      categoryId === 'giftcard' || /문화상품권|포인트리|리브머니|상품권/i.test(effectiveMerchant)

    if (sameDayCashout) {
      effectiveNote = effectiveNote.replace(/\[redeemed:[^\]]+\]/g, '').trim()
      effectiveNote = `${effectiveNote} [redeemed:true redeemed_at:${date} redeemed_amount:${numericAmount}]`.trim()
    } else if (initial && !sameDayCashout && isGiftcardOrPointree) {
      effectiveNote = effectiveNote.replace(/\[redeemed:[^\]]+\]/g, '').trim()
    }

    const payload = {
      date,
      merchant: effectiveMerchant,
      amount: numericAmount,
      categoryId,
      cardId: effectiveCardId,
      paymentMethod: effectivePaymentMethod,
      memo: memo.trim(),
      note: effectiveNote || undefined,
      excluded: effectiveExcluded,
      excludeFromSpend: effectiveExcludeFromSpend,
      categoryGroup,
      categoryMinor,
      ...(savingsCategory ? SAVINGS_SHEET : {}),
    }

    if (fixedExpense) {
      if (!useLinkedCandidate && matchingCandidates.length > 0 && !confirmDuplicate) {
        setConfirmNewWithCandidate(true)
        setError('')
        return
      }
      setConfirmNewWithCandidate(false)
      setSaving(true)
      setError('')
      try {
        const result = await applyFixedExpense(fixedExpense, {
          date,
          amount: numericAmount,
          merchant: merchant.trim() || (savingsCategory ? '저축' : fixedExpense.name),
          memo: memo.trim(),
          categoryId,
          cardId: effectiveCardId,
          paymentMethod: effectivePaymentMethod,
          excluded: effectiveExcluded,
          excludeFromSpend: effectiveExcludeFromSpend,
          linkTransactionId:
            useLinkedCandidate && effectiveLinkCandidateId
              ? effectiveLinkCandidateId
              : undefined,
          forceCreate:
            !useLinkedCandidate &&
            matchingCandidates.length > 0 &&
            confirmDuplicate,
        })
        if (!result.ok) {
          setError(result.message)
          return
        }
        setMonth(date.slice(0, 7))
        onClose()
      } finally {
        setSaving(false)
      }
      return
    }

    // 같은 날짜·분류·금액 거래가 이미 있으면 저장 전에 한 번 더 확인한다.
    if (!confirmDuplicate) {
      const matches = findManualDuplicates(
        state.transactions,
        { date, amount: numericAmount, categoryId },
        initial?.id,
      )
      if (matches.length > 0) {
        setDuplicates(matches)
        setError('')
        return
      }
    }

    setDuplicates([])

    if (initial) {
      const preservedSheetFields =
        initial.categoryId === categoryId
          ? {
              categoryMajor: initial.categoryMajor,
              categoryMinor: initial.categoryMinor,
              categoryGroup: initial.categoryGroup,
              correction: initial.correction,
              note: initial.note,
            }
          : {}
      const preservedFixedFields = {
        fixedExpenseId: initial.fixedExpenseId,
        fixedExpenseMonth: initial.fixedExpenseMonth,
      }

      updateTransaction({
        ...preservedSheetFields,
        ...preservedFixedFields,
        ...payload,
        paymentMethod: effectivePaymentMethod,
        id: initial.id,
      })
    } else {
      addTransaction(payload)
    }
    setMonth(date.slice(0, 7))
    onClose()
  }

  const handleDelete = () => {
    if (!initial) return
    const target = isSavingsCategory(initial.categoryId) ? '저축 내역' : '결제 내역'
    if (window.confirm(`${target}을 삭제할까요?`)) {
      deleteTransaction(initial.id)
      onClose()
    }
  }

  return (
    <Modal
      title={
        savingsCategory
          ? fixedExpense
            ? '고정저축 반영'
            : initial
              ? '저축 수정'
              : '저축 추가'
          : fixedExpense
            ? '고정지출 반영'
            : initial
              ? '결제 내역 수정'
              : '결제 추가'
      }
      subtitle={
        savingsCategory
          ? '저축은 생활비 지출과 카드 실적에 잡히지 않아요.'
          : fixedExpense
            ? '내용을 확인한 뒤 반영하면 실제 거래로 기록돼요.'
            : '카드 실적과 혜택이 자동으로 다시 계산돼요.'
      }
      onClose={onClose}
      footer={
        <div className="modal__actions">
          {initial ? (
            <button type="button" className="btn btn--ghost btn--danger" onClick={handleDelete}>
              <Icon name="trash" size={18} />
              삭제
            </button>
          ) : (
            <span />
          )}
          <div className="modal__actions-right">
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              취소
            </button>
            <button
              type="submit"
              form="transaction-form"
              className="btn btn--primary"
              disabled={saving}
            >
              {saving
                ? '반영 중…'
                : fixedExpense
                  ? '반영 완료'
                  : initial
                    ? '수정 완료'
                    : savingsCategory
                      ? '저축 저장'
                      : '저장'}
            </button>
          </div>
        </div>
      }
    >
      <form id="transaction-form" className="form" onSubmit={handleSubmit}>
        {fixedExpense && matchingCandidates.length > 0 && (
          <div className="duplicate-panel" role="status">
            <strong>이번 달에 일치하는 거래가 이미 있어요</strong>
            <p>
              기존 거래에 연결하면 중복 없이 고정지출로 표시돼요. 연결하지 않고
              새 거래로 반영하면 기존 거래와 함께 두 번 잡혀요.
            </p>
            <label className="duplicate-option">
              <input
                type="radio"
                name="fixed-link-mode"
                checked={useLinkedCandidate}
                onChange={() => setUseLinkedCandidate(true)}
              />
              <span>
                기존 거래에 연결
                <small>
                  중복 없이 기록해요. 일치하는 기존 거래가 있으면 기본으로
                  선택돼요.
                </small>
              </span>
            </label>
            {useLinkedCandidate && (
              <ul className="duplicate-list">
                {matchingCandidates.map((candidate) => (
                  <li key={candidate.id}>
                    <label>
                      <input
                        type="radio"
                        name="fixed-link-target"
                        checked={effectiveLinkCandidateId === candidate.id}
                        onChange={() => setLinkCandidateId(candidate.id)}
                      />
                      <span>
                        {candidate.merchant} · {candidate.date} ·{' '}
                        {won(candidate.amount)}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <label className="duplicate-option">
              <input
                type="radio"
                name="fixed-link-mode"
                checked={!useLinkedCandidate}
                onChange={() => setUseLinkedCandidate(false)}
              />
              <span>새 거래로 반영</span>
            </label>
          </div>
        )}

        {fixedExpense &&
          matchingCandidates.length > 0 &&
          !useLinkedCandidate &&
          confirmNewWithCandidate && (
            <div className="duplicate-panel duplicate-panel--warn" role="alert">
              <strong>기존 거래가 지출에 그대로 남아요</strong>
              <p>
                새 거래로 반영하면 아래 거래와 합쳐져 이번 달 지출이 두 번
                잡힙니다. 기존 거래에 연결하거나, 반영 후 기존 거래를 취소해
                주세요.
              </p>
              <ul className="duplicate-list">
                {matchingCandidates.map((candidate) => (
                  <li key={candidate.id}>
                    <span>
                      {candidate.merchant || '이름 없는 거래'} · {candidate.date} ·{' '}
                      {won(candidate.amount)}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="duplicate-panel__actions">
                <button
                  type="button"
                  className="btn btn--tiny btn--ghost"
                  onClick={() => setConfirmNewWithCandidate(false)}
                >
                  취소
                </button>
                <button
                  type="button"
                  className="btn btn--tiny btn--ghost"
                  onClick={() => setUseLinkedCandidate(true)}
                >
                  기존 거래에 연결
                </button>
                <button
                  type="button"
                  className="btn btn--tiny btn--primary"
                  onClick={() => void submit(true)}
                >
                  그래도 새로 반영
                </button>
              </div>
            </div>
          )}

        {duplicates.length > 0 && (
          <div className="duplicate-panel duplicate-panel--warn" role="alert">
            <strong>이미 있는 거래예요</strong>
            <p>같은 날짜·분류·금액의 거래가 이미 있어요. 그래도 저장할까요?</p>
            <ul className="duplicate-list">
              {duplicates.map((duplicate) => (
                <li key={duplicate.id}>
                  <span>
                    {duplicate.merchant} · {duplicate.date} ·{' '}
                    {won(duplicate.amount)}
                  </span>
                </li>
              ))}
            </ul>
            <div className="duplicate-panel__actions">
              <button
                type="button"
                className="btn btn--tiny btn--ghost"
                onClick={() => setDuplicates([])}
              >
                취소
              </button>
              <button
                type="button"
                className="btn btn--tiny btn--primary"
                onClick={() => void submit(true)}
              >
                그래도 저장
              </button>
            </div>
          </div>
        )}

        <div className="field field--amount">
          <label htmlFor="tx-amount">{savingsCategory ? '저축 금액' : '결제 금액'}</label>
          <div className="amount-input">
            <input
              id="tx-amount"
              inputMode="numeric"
              autoComplete="off"
              placeholder="0"
              value={numericAmount ? numericAmount.toLocaleString('ko-KR') : ''}
              onChange={(event) =>
                setAmount(event.target.value.replace(/[^\d]/g, '').slice(0, 10))
              }
            />
            <span>원</span>
          </div>
        </div>

        {numericAmount > 0 && !savingsCategory && best && (
          <div className={`recommend${bestMatched ? ' recommend--matched' : ''}`}>
            <span className="recommend__icon">
              <Icon name="sparkles" size={18} />
            </span>
            <div className="recommend__body">
              <span className="recommend__eyebrow">
                쎈 추천 · 예상 혜택 {won(best.gain)}
                {best.gain > 0 && best.recommendedPaymentMethod === '간편결제'
                  ? ' · ⚡ 간편결제 시'
                  : ''}
              </span>
              <strong>{best.card.name}</strong>
              <p>{best.reason}</p>
            </div>
            {!bestMatched ? (
              <button
                type="button"
                className="btn btn--tiny btn--primary"
                onClick={handleApplyBest}
              >
                {extraGain > 0 ? `+${won(extraGain)}` : '적용'}
              </button>
            ) : (
              <span className="recommend__check">
                <Icon name="check" size={18} />
              </span>
            )}
          </div>
        )}

        <div className="field">
          <label htmlFor="tx-merchant">{savingsCategory ? '저축처' : '결제처'}</label>
          <input
            id="tx-merchant"
            type="text"
            placeholder={savingsCategory ? '예: 청년도약계좌' : '예: 스타벅스 강남점'}
            value={merchant}
            onChange={(event) => {
              const val = event.target.value
              setMerchant(val)
              if (!initial && /상품권|북앤라이프|도서문화|해피머니|컬쳐랜드/i.test(val)) {
                setCategoryId('giftcard')
                setExcludeFromSpend(true)
                setExcluded(false)
              }
              if (!initial && /포인트리|리브머니/i.test(val)) {
                setCategoryId('giftcard')
                setExcludeFromSpend(true)
                setExcluded(false)
                setSameDayCashout(true)
              }
            }}
          />
        </div>

        <div className="field">
          <label>카테고리</label>
          <div className="chip-grid">
            {CATEGORIES.map((category) => (
              <button
                key={category.id}
                type="button"
                className={`chip chip--category${
                  categoryId === category.id ? ' is-active' : ''
                }`}
                disabled={Boolean(fixedExpense)}
                onClick={() => {
                  setCategoryId(category.id)
                  if (isSavingsCategory(category.id)) {
                    setCardId(null)
                    setExcluded(true)
                    setExcludeFromSpend(false)
                  } else if (category.id === 'giftcard') {
                    setExcludeFromSpend(true)
                    setExcluded(false)
                    if (/포인트리|리브머니/i.test(merchant)) {
                      setSameDayCashout(true)
                    }
                  } else if (savingsCategory) {
                    setExcluded(false)
                  }
                }}
                style={
                  categoryId === category.id
                    ? { borderColor: category.color, background: `${category.color}14` }
                    : undefined
                }
              >
                <span>{category.emoji}</span>
                {category.label}
              </button>
            ))}
          </div>
          {fixedExpense && (
            <span className="field__hint">
              고정지출·저축 카테고리는 설정에서 변경할 수 있어요.
            </span>
          )}
        </div>

        {!savingsCategory && (
          <div className="field">
            <label>결제수단</label>
            <div className="chip-row">
              {paymentMethodOptions(selectedCard, initial?.paymentMethod).map(
                (method) => {
                  const active = paymentMethod === method
                  return (
                    <button
                      key={method}
                      type="button"
                      className={`chip${active ? ' is-active' : ''}`}
                      onClick={() => handlePaymentMethodChange(method)}
                      style={
                        active
                          ? selectedCard
                            ? {
                                borderColor: selectedCard.colorFrom,
                                background: `${selectedCard.colorFrom}14`,
                              }
                            : { borderColor: 'var(--accent)' }
                          : undefined
                      }
                    >
                      <span aria-hidden="true">{PAYMENT_METHOD_EMOJI[method]}</span>
                      {method}
                    </button>
                  )
                },
              )}
            </div>
            <span className="field__hint">
              {!cardApplicable
                ? `${paymentMethod}은(는) 카드가 아니라 카드 실적·혜택 계산에 포함되지 않아요.`
                : paymentMethod === '간편결제' && cardId === null
                  ? '페이머니(선불 충전금/계좌) 결제는 카드 실적·혜택 계산에 포함되지 않아요.'
                  : cardId === null
                    ? '카드를 선택하면 혜택이 계산돼요.'
                    : '간편결제 혜택(예: MG+ S 10%)은 간편결제를 선택해야 적용돼요.'}
            </span>
          </div>
        )}

        {savingsCategory ? (
          <div className="field">
            <label>결제 카드</label>
            <p className="field__hint">
              저축은 카드 실적·혜택과 무관하게 계좌이체로 기록돼요.
            </p>
          </div>
        ) : cardApplicable ? (
          <div className="field">
            <label>{paymentMethod === '간편결제' ? '결제 수단 / 카드' : '결제 카드'}</label>
            <div className="chip-row">
              <button
                type="button"
                className={`chip${cardId === null ? ' is-active' : ''}`}
                onClick={() => handleCardChange(null)}
              >
                <Icon name="wallet" size={16} />
                {paymentMethod === '간편결제' ? '페이머니 (카드 없음)' : '현금·계좌'}
              </button>
              {sortedCards.map((card) => {
                const isFav = favoriteCardIds.includes(card.id)
                const cardMonth = computeCardMonth(card, state.transactions, month)
                const cardEvent = card.event
                let eventBadge: string | null = null
                if (cardEvent) {
                  const eventTxs = state.transactions.filter(
                    (t) =>
                      t.cardId === card.id &&
                      t.date >= '2026-11-01' &&
                      t.date <= cardEvent.deadline &&
                      !t.excluded &&
                      t.amount > 0,
                  )
                  const eventTotal = eventTxs.reduce((sum, t) => sum + t.amount, 0)
                  const minSp = cardEvent.minSimplePayAmount ?? 10_000
                  const hasSp = cardEvent.requireSimplePay
                    ? eventTxs.some((t) => t.paymentMethod === '간편결제' && t.amount >= minSp)
                    : true
                  if (eventTotal < cardEvent.targetAmount || !hasSp) {
                    eventBadge = '이벤트'
                  }
                }
                const reqBadge =
                  !cardMonth.inGracePeriod &&
                  card.minSpendForBenefits > 0 &&
                  cardMonth.toRequirement > 0
                    ? '실적 채움'
                    : null

                return (
                  <button
                    key={card.id}
                    type="button"
                    className={`chip${cardId === card.id ? ' is-active' : ''}${isFav ? ' chip--fav' : ''}`}
                    onClick={() => handleCardChange(card.id)}
                    style={
                      cardId === card.id
                        ? { borderColor: card.colorFrom, background: `${card.colorFrom}14` }
                        : undefined
                    }
                  >
                    <span
                      className="chip__dot"
                      style={{ background: `linear-gradient(135deg, ${card.colorFrom}, ${card.colorTo})` }}
                    />
                    {isFav && <span className="chip__fav-star" title="즐겨찾기">⭐</span>}
                    {card.name}
                    {eventBadge && (
                      <span className="chip__tag chip__tag--event">
                        {eventBadge}
                      </span>
                    )}
                    {!eventBadge && reqBadge && (
                      <span className="chip__tag chip__tag--req">
                        {reqBadge}
                      </span>
                    )}
                    {!card.active && ' (숨김)'}
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}

        <div className="field-row">
          <div className="field">
            <label htmlFor="tx-date">날짜</label>
            <input
              id="tx-date"
              type="date"
              value={date}
              max={fixedExpense ? undefined : todayISO()}
              onChange={(event) => setDate(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="tx-memo">메모 (선택)</label>
            <input
              id="tx-memo"
              type="text"
              placeholder="예: 팀 회식"
              value={memo}
              onChange={(event) => setMemo(event.target.value)}
            />
          </div>
        </div>

        {savingsCategory ? (
          <p className="form__hint">
            저축은 카드 실적과 혜택에 잡히지 않아요. 생활비 지출에도 포함되지 않아요.
          </p>
        ) : (
          <>
            {(categoryId === 'giftcard' || /상품권|포인트리|리브머니/i.test(merchant)) && (
              <label className="switch-row">
                <span>
                  당일 현금화 완료 (미현금화 목록 제외)
                  <small>KB포인트리나 충전 당일 현금화한 상품권을 완료 상태로 관리해요</small>
                </span>
                <input
                  type="checkbox"
                  checked={sameDayCashout}
                  onChange={(event) => {
                    const checked = event.target.checked
                    setSameDayCashout(checked)
                    if (checked) {
                      setExcludeFromSpend(true)
                      setExcluded(false)
                    }
                  }}
                />
                <span className="switch" aria-hidden="true" />
              </label>
            )}

            <label className="switch-row">
              <span>
                총 지출에서 제외 (실적 채움용)
                <small>실적용 문화상품권처럼 카드 실적은 채우고 총 지출에서는 빼요</small>
              </span>
              <input
                type="checkbox"
                checked={excludeFromSpend}
                onChange={(event) => {
                  const checked = event.target.checked
                  setExcludeFromSpend(checked)
                  if (checked) {
                    setExcluded(false)
                  }
                }}
              />
              <span className="switch" aria-hidden="true" />
            </label>

            <label className="switch-row">
              <span>
                실적·혜택 계산에서 제외
                <small>보험료, 세금처럼 카드 실적/혜택 대상에서 제외해요</small>
              </span>
              <input
                type="checkbox"
                checked={excluded}
                disabled={excludeFromSpend}
                onChange={(event) => {
                  const checked = event.target.checked
                  setExcluded(checked)
                  if (checked) {
                    setExcludeFromSpend(false)
                  }
                }}
              />
              <span className="switch" aria-hidden="true" />
            </label>
          </>
        )}

        {error && <p className="form__error">{error}</p>}
      </form>
    </Modal>
  )
}
