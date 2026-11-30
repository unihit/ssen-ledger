import { useEffect, useRef } from 'react'
import { Icon } from './Icon'

export interface FilterDropdownOption {
  value: string
  label: string
  emoji?: string
  dotGradient?: [string, string]
  favorite?: boolean
  count?: number
  muted?: boolean
}

export interface FilterDropdownProps {
  label: string
  value: string
  allValue?: string
  options: FilterDropdownOption[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onChange: (value: string) => void
  columns?: 1 | 2
}

export function FilterDropdown({
  label,
  value,
  allValue = 'all',
  options,
  open,
  onOpenChange,
  onChange,
  columns = 1,
}: FilterDropdownProps) {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return

    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        onOpenChange(false)
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onOpenChange(false)
      }
    }

    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open, onOpenChange])

  const isFiltered = value !== allValue
  const selected =
    options.find((option) => option.value === value) ?? options[0]

  return (
    <div className="filter-dropdown" ref={containerRef}>
      <div className="filter-dropdown__control">
        <button
          type="button"
          className={`filter-dropdown__trigger${open ? ' is-open' : ''}${
            isFiltered ? ' is-filtered' : ''
          }`}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={label}
          onClick={() => onOpenChange(!open)}
        >
          <span className="filter-dropdown__value">
            {selected?.dotGradient ? (
              <span
                className="filter-dropdown__dot"
                style={{
                  background: `linear-gradient(135deg, ${selected.dotGradient[0]}, ${selected.dotGradient[1]})`,
                }}
              />
            ) : selected?.emoji ? (
              <span className="filter-dropdown__emoji" aria-hidden="true">
                {selected.emoji}
              </span>
            ) : null}
            <span className="filter-dropdown__text">
              {selected?.label ?? label}
            </span>
          </span>
          <Icon
            name="chevronDown"
            size={15}
            className="filter-dropdown__chevron"
          />
        </button>

        {isFiltered && (
          <button
            type="button"
            className="filter-dropdown__clear"
            aria-label={`${label} 초기화`}
            title="선택 해제"
            onClick={(event) => {
              event.stopPropagation()
              onChange(allValue)
              onOpenChange(false)
            }}
          >
            <Icon name="close" size={12} />
          </button>
        )}
      </div>

      {open && (
        <div
          className={`filter-dropdown__menu${
            columns === 2 ? ' filter-dropdown__menu--grid' : ''
          }`}
          role="listbox"
          aria-label={label}
        >
          {options.map((option) => {
            const isSelected = option.value === value
            const isAll = option.value === allValue
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`filter-dropdown__option${
                  isSelected ? ' is-selected' : ''
                }${isAll ? ' filter-dropdown__option--all' : ''}${
                  option.muted && !isSelected ? ' is-muted' : ''
                }`}
                onClick={() => {
                  onChange(option.value)
                  onOpenChange(false)
                }}
              >
                {option.dotGradient ? (
                  <span
                    className="filter-dropdown__dot"
                    style={{
                      background: `linear-gradient(135deg, ${option.dotGradient[0]}, ${option.dotGradient[1]})`,
                    }}
                  />
                ) : option.emoji ? (
                  <span className="filter-dropdown__emoji" aria-hidden="true">
                    {option.emoji}
                  </span>
                ) : null}
                <span className="filter-dropdown__option-label">
                  {option.label}
                  {option.favorite && (
                    <Icon
                      name="starFilled"
                      size={11}
                      className="filter-dropdown__star"
                    />
                  )}
                </span>
                {option.count !== undefined && (
                  <span className="filter-dropdown__count">
                    {option.count}
                  </span>
                )}
                {isSelected && (
                  <Icon
                    name="check"
                    size={14}
                    className="filter-dropdown__check"
                  />
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
