export interface ShoppingEvent {
  id: string
  name: string
  emoji: string
  /** YYYY-MM-DD (inclusive) */
  startDate: string
  /** YYYY-MM-DD (inclusive) */
  endDate: string
  /** Short display label, e.g. '11/27' or '11/1~15' */
  dateLabel: string
  /** Whether to also show a badge on LedgerPage date headers */
  highlightDay?: boolean
  tip: string
  /** Set to false to hide a built-in or custom event without deleting */
  active?: boolean
}

export function formatShoppingDateLabel(startDate: string, endDate: string): string {
  const sm = Number(startDate.slice(5, 7))
  const sd = Number(startDate.slice(8, 10))
  const em = Number(endDate.slice(5, 7))
  const ed = Number(endDate.slice(8, 10))
  if (startDate === endDate) return `${sm}/${sd}`
  if (sm === em) return `${sm}/${sd}~${ed}`
  return `${sm}/${sd}~${em}/${ed}`
}

function toIsoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function formatUtcIso(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function shortMonthDay(isoDate: string): string {
  return `${Number(isoDate.slice(5, 7))}/${Number(isoDate.slice(8, 10))}`
}

/** 미국 추수감사절(11월 넷째 목요일) 다음 날인 블랙프라이데이 날짜 */
export function blackFridayDate(year: number): string {
  const nov1 = new Date(Date.UTC(year, 10, 1))
  const dayOfWeek = nov1.getUTCDay() // 0=Sun..4=Thu
  const firstThursday = 1 + ((4 - dayOfWeek + 7) % 7)
  const fourthThursday = firstThursday + 21
  const bf = new Date(Date.UTC(year, 10, fourthThursday + 1))
  return formatUtcIso(bf)
}

/** 블랙프라이데이 다음 주 월요일인 사이버먼데이 날짜 (12월 초로 넘어갈 수 있음) */
export function cyberMondayDate(year: number): string {
  const bf = new Date(`${blackFridayDate(year)}T00:00:00.000Z`)
  bf.setUTCDate(bf.getUTCDate() + 3)
  return formatUtcIso(bf)
}

function eventsForYear(year: number): ShoppingEvent[] {
  const bf = blackFridayDate(year)
  const cm = cyberMondayDate(year)
  return [
    {
      id: `new-year-${year}`,
      name: '신년 세일',
      emoji: '🎊',
      startDate: toIsoDate(year, 1, 1),
      endDate: toIsoDate(year, 1, 7),
      dateLabel: '1/1~7',
      tip: '새해 첫 주 온라인·백화점 세일 기간이에요. 예산을 먼저 확인해 보세요.',
    },
    {
      id: `family-month-${year}`,
      name: '가정의 달',
      emoji: '💐',
      startDate: toIsoDate(year, 5, 1),
      endDate: toIsoDate(year, 5, 8),
      dateLabel: '5/1~8',
      tip: '어린이날·어버이날 선물 지출이 집중되는 기간이에요.',
    },
    {
      id: `big-smile-may-${year}`,
      name: '빅스마일데이',
      emoji: '😄',
      startDate: toIsoDate(year, 5, 7),
      endDate: toIsoDate(year, 5, 20),
      dateLabel: '5/7~20',
      tip: 'G마켓·옥션 상반기 빅스마일데이 행사 기간이에요.',
    },
    {
      id: `prime-day-${year}`,
      name: '프라임데이 시즌',
      emoji: '📦',
      startDate: toIsoDate(year, 7, 8),
      endDate: toIsoDate(year, 7, 16),
      dateLabel: '7월 중순',
      tip: '아마존·국내 이커머스 여름 빅세일 시즌이에요.',
    },
    {
      id: `big-smile-nov-${year}`,
      name: '빅스마일데이',
      emoji: '😄',
      startDate: toIsoDate(year, 11, 1),
      endDate: toIsoDate(year, 11, 11),
      dateLabel: '11/1~11',
      tip: 'G마켓·옥션 하반기 빅스마일데이 행사 기간이에요.',
    },
    {
      id: `korea-sale-festa-${year}`,
      name: '코리아세일페스타',
      emoji: '🛍️',
      startDate: toIsoDate(year, 11, 1),
      endDate: toIsoDate(year, 11, 15),
      dateLabel: '11/1~15',
      tip: '국내 유통·가전·패션 할인 행사가 집중되는 기간이에요.',
    },
    {
      id: `singles-day-${year}`,
      name: '광군제 (11.11)',
      emoji: '🏷️',
      startDate: toIsoDate(year, 11, 11),
      endDate: toIsoDate(year, 11, 11),
      dateLabel: '11/11',
      highlightDay: true,
      tip: '11.11 글로벌·국내 특가 데이예요. 카드 간편결제 혜택을 확인해 보세요.',
    },
    {
      id: `black-friday-${year}`,
      name: '블랙프라이데이',
      emoji: '🖤',
      startDate: bf,
      endDate: bf,
      dateLabel: shortMonthDay(bf),
      highlightDay: true,
      tip: '연중 최대 해외직구·전자제품·패션 할인일이에요.',
    },
    {
      id: `cyber-monday-${year}`,
      name: '사이버먼데이',
      emoji: '💻',
      startDate: cm,
      endDate: cm,
      dateLabel: shortMonthDay(cm),
      highlightDay: true,
      tip: '블랙프라이데이 직후 온라인·IT·가전 특가 데이예요.',
    },
    {
      id: `boxing-day-${year}`,
      name: '박싱데이·연말 세일',
      emoji: '🎁',
      startDate: toIsoDate(year, 12, 26),
      endDate: toIsoDate(year, 12, 31),
      dateLabel: '12/26~31',
      highlightDay: true,
      tip: '연말 시즌오프·박싱데이 할인 기간이에요.',
    },
  ]
}

function mergedEventsForYear(
  year: number,
  customEvents: ShoppingEvent[] = [],
): ShoppingEvent[] {
  const yearStart = `${year}-01-01`
  const yearEnd = `${year}-12-31`
  const byId = new Map<string, ShoppingEvent>()

  for (const event of eventsForYear(year)) {
    byId.set(event.id, event)
  }

  for (const event of customEvents) {
    if (!event || typeof event !== 'object') continue
    if (!event.id || !event.name || !event.startDate || !event.endDate) continue
    if (event.startDate > yearEnd || event.endDate < yearStart) continue
    byId.set(event.id, {
      ...event,
      emoji: event.emoji || '🏷️',
      dateLabel:
        event.dateLabel || formatShoppingDateLabel(event.startDate, event.endDate),
      tip: event.tip ?? '',
    })
  }

  return [...byId.values()].filter((event) => event.active !== false)
}

function diffDaysUtc(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(`${fromIso}T00:00:00Z`)
  const toMs = Date.parse(`${toIso}T00:00:00Z`)
  return Math.round((toMs - fromMs) / (1000 * 60 * 60 * 24))
}

const STATUS_SORT_ORDER: Record<ShoppingEventStatusKind, number> = {
  today: 0,
  active: 1,
  upcoming: 2,
  past: 3,
}

export type ShoppingEventStatusKind = 'today' | 'active' | 'upcoming' | 'past'

export interface ShoppingEventStatus {
  kind: ShoppingEventStatusKind
  label: string
  closingSoon?: boolean
}

export function shoppingEventsForMonth(
  month: string,
  customEvents?: ShoppingEvent[],
  today?: string,
): ShoppingEvent[] {
  const year = Number(month.slice(0, 4))
  if (!Number.isInteger(year)) return []
  const monthStart = `${month}-01`
  const monthEnd = `${month}-31`
  const events = mergedEventsForYear(year, customEvents).filter(
    (event) => event.startDate <= monthEnd && event.endDate >= monthStart,
  )
  if (!today) {
    return events.sort((a, b) => a.startDate.localeCompare(b.startDate))
  }
  return events.sort((a, b) => {
    const sa = shoppingEventStatus(a, today)
    const sb = shoppingEventStatus(b, today)
    const rankDiff = STATUS_SORT_ORDER[sa.kind] - STATUS_SORT_ORDER[sb.kind]
    if (rankDiff !== 0) return rankDiff
    if (sa.kind === 'today' || sa.kind === 'active') {
      return (
        a.endDate.localeCompare(b.endDate) ||
        a.startDate.localeCompare(b.startDate)
      )
    }
    return (
      a.startDate.localeCompare(b.startDate) ||
      a.endDate.localeCompare(b.endDate)
    )
  })
}

export function shoppingEventForDate(
  date: string,
  customEvents?: ShoppingEvent[],
): ShoppingEvent | undefined {
  const year = Number(date.slice(0, 4))
  if (!Number.isInteger(year)) return undefined
  const matches = mergedEventsForYear(year, customEvents).filter(
    (event) =>
      event.highlightDay && event.startDate <= date && date <= event.endDate,
  )
  return (
    matches.find((event) => event.startDate === event.endDate) ?? matches[0]
  )
}

export function shoppingEventStatus(
  event: ShoppingEvent,
  today: string,
): ShoppingEventStatus {
  if (event.startDate === event.endDate && today === event.startDate) {
    return { kind: 'today', label: '오늘', closingSoon: true }
  }
  if (today >= event.startDate && today <= event.endDate) {
    const daysLeft = diffDaysUtc(today, event.endDate)
    if (daysLeft === 0) {
      return { kind: 'active', label: '오늘 마감', closingSoon: true }
    }
    if (daysLeft <= 3) {
      return { kind: 'active', label: `D-${daysLeft} 마감`, closingSoon: true }
    }
    return { kind: 'active', label: '진행 중' }
  }
  if (today < event.startDate) {
    const diffDays = diffDaysUtc(today, event.startDate)
    return { kind: 'upcoming', label: `D-${diffDays}` }
  }
  return { kind: 'past', label: '종료' }
}
