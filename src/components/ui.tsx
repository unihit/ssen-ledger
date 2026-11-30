import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'
import { currentMonth, isFutureMonth, monthLabel, shiftMonth } from '../lib/date'

export function Progress({
  value,
  max,
  tone,
  thin,
}: {
  value: number
  max: number
  tone?: 'accent' | 'success' | 'warn' | 'danger' | 'light'
  thin?: boolean
}) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0
  const auto = pct >= 100 ? 'danger' : pct >= 80 ? 'warn' : 'accent'
  const finalTone = tone ?? auto
  return (
    <div className={`progress${thin ? ' progress--thin' : ''}`}>
      <div
        className={`progress__bar progress__bar--${finalTone}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  )
}

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode
  tone?: 'neutral' | 'accent' | 'success' | 'warn' | 'danger'
}) {
  return <span className={`badge badge--${tone}`}>{children}</span>
}

export function MonthPicker({
  month,
  onChange,
  dark,
}: {
  month: string
  onChange: (month: string) => void
  dark?: boolean
}) {
  const curMonth = currentMonth()
  const currentYear = Number(curMonth.slice(0, 4))
  const [open, setOpen] = useState(false)
  const [viewYear, setViewYear] = useState(() => Number(month.slice(0, 4)))
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const handleToggleOpen = () => {
    if (!open) {
      setViewYear(Number(month.slice(0, 4)))
    }
    setOpen((prev) => !prev)
  }

  const handleSelectMonth = (nextMonth: string) => {
    onChange(nextMonth)
    setOpen(false)
  }

  return (
    <div
      ref={containerRef}
      className={`month-picker${dark ? ' month-picker--dark' : ''}`}
    >
      <button
        type="button"
        className="month-picker__button"
        onClick={() => {
          setOpen(false)
          onChange(shiftMonth(month, -1))
        }}
        aria-label="이전 달"
      >
        <Icon name="left" size={18} />
      </button>
      <button
        type="button"
        className={`month-picker__label${open ? ' is-open' : ''}`}
        onClick={handleToggleOpen}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="달력에서 연·월 선택"
      >
        {monthLabel(month)}
      </button>
      <button
        type="button"
        className="month-picker__button"
        onClick={() => {
          setOpen(false)
          onChange(shiftMonth(month, 1))
        }}
        aria-label="다음 달"
        disabled={month >= curMonth}
      >
        <Icon name="right" size={18} />
      </button>

      {open && (
        <div
          className="month-picker__popover"
          role="dialog"
          aria-label="연·월 선택"
        >
          <div className="month-picker__popover-head">
            <button
              type="button"
              className="month-picker__button"
              onClick={() => setViewYear((y) => y - 1)}
              aria-label="이전 연도"
            >
              <Icon name="left" size={16} />
            </button>
            <strong className="month-picker__year">{viewYear}년</strong>
            <button
              type="button"
              className="month-picker__button"
              onClick={() => setViewYear((y) => Math.min(currentYear, y + 1))}
              aria-label="다음 연도"
              disabled={viewYear >= currentYear}
            >
              <Icon name="right" size={16} />
            </button>
          </div>
          <div className="month-picker__grid">
            {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => {
              const ym = `${viewYear}-${String(m).padStart(2, '0')}`
              const isSelected = ym === month
              const isCurrent = ym === curMonth
              const isDisabled = isFutureMonth(ym)
              return (
                <button
                  key={ym}
                  type="button"
                  className={`month-picker__cell${
                    isSelected ? ' is-selected' : ''
                  }${isCurrent ? ' is-current' : ''}`}
                  onClick={() => handleSelectMonth(ym)}
                  disabled={isDisabled}
                >
                  {m}월
                </button>
              )
            })}
          </div>
          <div className="month-picker__popover-foot">
            <button
              type="button"
              className="month-picker__today-btn"
              onClick={() => handleSelectMonth(curMonth)}
              disabled={month === curMonth}
            >
              이번 달
            </button>
            <button
              type="button"
              className="month-picker__close-btn"
              onClick={() => setOpen(false)}
            >
              닫기
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function EmptyState({
  emoji,
  title,
  body,
}: {
  emoji: string
  title: string
  body?: string
}) {
  return (
    <div className="empty">
      <div className="empty__emoji">{emoji}</div>
      <strong>{title}</strong>
      {body && <p>{body}</p>}
    </div>
  )
}

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
}: {
  title: string
  subtitle?: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}) {
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', handleKey)
      document.body.style.overflow = previous
    }
  }, [onClose])

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal__header">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="닫기">
            <Icon name="close" size={20} />
          </button>
        </header>
        <div className="modal__body">{children}</div>
        {footer && <footer className="modal__footer">{footer}</footer>}
      </div>
    </div>,
    document.body,
  )
}

export function nextMonthLabel(month: string): string {
  const next = shiftMonth(month, 1)
  return isFutureMonth(next) ? '다음 달' : `${monthLabel(next)}`
}
