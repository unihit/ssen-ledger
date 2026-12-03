import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Icon, type IconName } from './components/Icon'
import { TransactionModal } from './components/TransactionModal'
import { UpdateBanner } from './components/UpdateBanner'
import { navigateTo } from './lib/scroll'
import { useApp } from './store'
import type { Tab } from './nav'
import type { FixedExpense, Transaction, TransactionDraft } from './types'
import { HomePage } from './pages/HomePage'
import { LedgerPage } from './pages/LedgerPage'

const loadCardsPage = () => import('./pages/CardsPage')
const loadReportPage = () => import('./pages/ReportPage')
const loadSettingsPage = () => import('./pages/SettingsPage')

const CardsPage = lazy(() =>
  loadCardsPage().then((m) => ({ default: m.CardsPage })),
)
const ReportPage = lazy(() =>
  loadReportPage().then((m) => ({ default: m.ReportPage })),
)
const SettingsPage = lazy(() =>
  loadSettingsPage().then((m) => ({ default: m.SettingsPage })),
)

function preloadTab(target: Tab) {
  if (target === 'cards') void loadCardsPage()
  else if (target === 'report') void loadReportPage()
  else if (target === 'settings') void loadSettingsPage()
}

const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'home', label: '홈', icon: 'home' },
  { id: 'ledger', label: '가계부', icon: 'ledger' },
  { id: 'cards', label: '카드', icon: 'card' },
  { id: 'report', label: '리포트', icon: 'chart' },
  { id: 'settings', label: '설정', icon: 'settings' },
]

export default function App() {
  const topbarRef = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    const topbar = topbarRef.current
    const app = topbar?.parentElement
    if (!topbar || !app) return

    const updateHeight = () => {
      app.style.setProperty('--topbar-height', `${topbar.getBoundingClientRect().height}px`)
    }
    updateHeight()
    const observer = new ResizeObserver(updateHeight)
    observer.observe(topbar)
    return () => observer.disconnect()
  }, [])

  const { month, linkFixedExpenseTransaction } = useApp()
  const [tab, setTab] = useState<Tab>('home')
  const [visitedTabs, setVisitedTabs] = useState<Record<Tab, boolean>>({
    home: true,
    ledger: false,
    cards: false,
    report: false,
    settings: false,
  })
  const [editor, setEditor] = useState<{
    transaction?: Transaction
    fixedExpense?: FixedExpense
    candidates?: Transaction[]
    draft?: TransactionDraft
  } | null>(null)
  const [showScrollTop, setShowScrollTop] = useState(false)

  useEffect(() => {
    if (tab !== 'home' && tab !== 'report') {
      setShowScrollTop(false)
      return
    }

    let frame = 0
    const update = () => {
      frame = 0
      const next = window.scrollY > 200
      setShowScrollTop((prev) => (prev === next ? prev : next))
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update)
    }

    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [tab])

  useEffect(() => {
    const idleWindow = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    const preloadAll = () => {
      void loadCardsPage()
      void loadReportPage()
      void loadSettingsPage()
    }
    if (typeof idleWindow.requestIdleCallback === 'function') {
      const id = idleWindow.requestIdleCallback(preloadAll, { timeout: 1200 })
      return () => idleWindow.cancelIdleCallback?.(id)
    }
    const timer = window.setTimeout(preloadAll, 250)
    return () => window.clearTimeout(timer)
  }, [])

  useLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [tab])

  const selectTab = useCallback((nextTab: Tab) => {
    preloadTab(nextTab)
    setVisitedTabs((prev) =>
      prev[nextTab] ? prev : { ...prev, [nextTab]: true },
    )
    setTab(nextTab)
  }, [])

  const openAdd = useCallback(() => setEditor({}), [])
  const openEdit = useCallback(
    (transaction: Transaction) => setEditor({ transaction }),
    [],
  )
  const openFixedExpense = useCallback(
    (fixedExpense: FixedExpense, candidates?: Transaction[]) =>
      setEditor({ fixedExpense, candidates }),
    [],
  )
  const openQuickAdd = useCallback(
    (draft: TransactionDraft) => setEditor({ draft }),
    [],
  )

  const handleLinkFixedExpense = useCallback(
    async (fixedExpense: FixedExpense, transactionId: string) => {
      const result = await linkFixedExpenseTransaction(fixedExpense, transactionId)
      if (!result.ok) window.alert(result.message)
    },
    [linkFixedExpenseTransaction],
  )

  const nav = (mobile: boolean) => (
    <nav
      className={`nav ${mobile ? 'nav--mobile' : 'nav--desktop'}`}
      aria-label="주요 메뉴"
    >
      {TABS.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`nav__item${tab === item.id ? ' is-active' : ''}`}
          onPointerDown={() => preloadTab(item.id)}
          onMouseEnter={() => preloadTab(item.id)}
          onClick={() => selectTab(item.id)}
          aria-current={tab === item.id ? 'page' : undefined}
        >
          <Icon name={item.icon} size={mobile ? 21 : 18} />
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  )

  return (
    <div className="app">
      <header className="topbar" ref={topbarRef}>
        <div className="topbar__inner">
          <button
            type="button"
            className="brand"
            onClick={() => selectTab('home')}
            aria-label="쎈 가계부 홈으로"
          >
            <span className="brand__mark">쎈</span>
            <span className="brand__text">
              <strong>쎈 가계부</strong>
              <small>카드 혜택까지 챙기는 가계부</small>
            </span>
          </button>
          {nav(false)}
        </div>
      </header>

      <main className="main">
        <div className="tab-pane" hidden={tab !== 'home'}>
          <HomePage onAdd={openAdd} onEdit={openEdit} onNavigate={selectTab} />
        </div>
        {visitedTabs.ledger && (
          <div className="tab-pane" hidden={tab !== 'ledger'}>
            <LedgerPage
              active={tab === 'ledger'}
              onAdd={openAdd}
              onEdit={openEdit}
              onApplyFixedExpense={openFixedExpense}
              onLinkFixedExpense={handleLinkFixedExpense}
            />
          </div>
        )}
        {visitedTabs.cards && (
          <div className="tab-pane" hidden={tab !== 'cards'}>
            <Suspense fallback={<div className="page" />}>
              <CardsPage active={tab === 'cards'} onQuickAdd={openQuickAdd} />
            </Suspense>
          </div>
        )}
        {visitedTabs.report && (
          <div className="tab-pane" hidden={tab !== 'report'}>
            <Suspense fallback={<div className="page" />}>
              <ReportPage />
            </Suspense>
          </div>
        )}
        {visitedTabs.settings && (
          <div className="tab-pane" hidden={tab !== 'settings'}>
            <Suspense fallback={<div className="page" />}>
              <SettingsPage active={tab === 'settings'} />
            </Suspense>
          </div>
        )}
      </main>

      {tab === 'ledger' && (
        <button
          type="button"
          className="fab"
          onClick={openAdd}
          aria-label="결제 추가"
        >
          <Icon name="plus" size={26} />
        </button>
      )}

      {(tab === 'home' || tab === 'report') && showScrollTop && (
        <button
          type="button"
          className="fab fab--top"
          onClick={() => navigateTo()}
          aria-label="맨 위로 이동"
          title="맨 위로 이동"
        >
          <Icon name="up" size={24} />
        </button>
      )}

      {nav(true)}

      <UpdateBanner />

      {editor && (
        <TransactionModal
          key={
            editor.transaction?.id ??
            editor.fixedExpense?.id ??
            (editor.draft ? 'draft' : 'new')
          }
          initial={editor.transaction}
          fixedExpense={editor.fixedExpense}
          candidates={editor.candidates}
          draft={editor.draft}
          month={month}
          onClose={() => setEditor(null)}
        />
      )}
    </div>
  )
}
