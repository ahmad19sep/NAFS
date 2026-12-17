'use client'

import { useCallback, useEffect, useState, type MouseEvent } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Home, Repeat, Sparkles, LayoutGrid, Plus, Search, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import QuickAddSheet from './QuickAddSheet'
import Sheet from './ui/Sheet'
import { haptic } from './ui/haptic'
import { isNavActive, navSections, type NavSection } from './ui/nav'
import { useDeenEnabled } from '@/hooks/useDeenEnabled'
import { QUICK_ADD_EVENT, type QuickAddIntent } from '@/lib/quick-add'

type Tab =
  | { kind: 'link'; href: string; icon: LucideIcon; label: string }
  | { kind: 'add' }
  | { kind: 'more' }

// Four destinations around the add button. Everything else lives one tap
// away in the More sheet (phones) or the sidebar (desktop).
const TABS: Tab[] = [
  { kind: 'link', href: '/dashboard', icon: Home, label: 'Home' },
  { kind: 'link', href: '/habits', icon: Repeat, label: 'Habits' },
  { kind: 'add' },
  { kind: 'link', href: '/coach', icon: Sparkles, label: 'Coach' },
  { kind: 'more' },
]
const PRIMARY_HREFS = TABS.flatMap((t) => (t.kind === 'link' ? [t.href] : []))

const tabClass = (active: boolean) =>
  cn(
    'group relative flex min-h-[52px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-[20px]',
    'transition-colors duration-150',
    active ? 'text-gold' : 'text-muted-foreground active:text-foreground',
  )

function TabInner({ icon: Icon, label, active }: { icon: LucideIcon; label: string; active: boolean }) {
  return (
    <>
      {/* Active pill / pressed feedback */}
      <span
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-x-1 inset-y-0 rounded-[18px] transition-colors duration-150',
          active ? 'bg-gold/[0.12]' : 'bg-transparent group-active:bg-white/[0.07]',
        )}
      />
      <Icon
        size={21}
        strokeWidth={active ? 2.3 : 1.8}
        aria-hidden
        className="relative transition-transform duration-150 ease-out group-active:scale-90"
      />
      <span className={cn('relative text-[10.5px] leading-none', active ? 'font-semibold' : 'font-medium')}>
        {label}
      </span>
    </>
  )
}

export default function BottomNav() {
  const pathname = usePathname()
  const router = useRouter()
  const deenEnabled = useDeenEnabled()
  const sections = navSections(deenEnabled)

  const [moreOpen, setMoreOpen] = useState(false)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  // Set when a card or the coach opens the sheet with a starting point;
  // cleared when the + button opens it plain.
  const [quickAddInitial, setQuickAddInitial] = useState<QuickAddIntent | null>(null)

  useEffect(() => {
    const onOpen = (e: Event) => {
      setQuickAddInitial((e as CustomEvent<QuickAddIntent>).detail ?? null)
      setMoreOpen(false)
      setQuickAddOpen(true)
    }
    window.addEventListener(QUICK_ADD_EVENT, onOpen)
    return () => window.removeEventListener(QUICK_ADD_EVENT, onOpen)
  }, [])

  // Home-screen shortcut "Quick add" lands on /dashboard?add=1.
  useEffect(() => {
    try {
      const url = new URL(window.location.href)
      if (url.searchParams.get('add') !== '1') return
      url.searchParams.delete('add')
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
      setQuickAddInitial(null)
      setQuickAddOpen(true)
    } catch {
      /* malformed URL — nothing to open */
    }
  }, [])

  // Ctrl/Cmd+K jumps to search from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        router.push('/search')
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [router])

  // Any navigation closes the More sheet.
  useEffect(() => { setMoreOpen(false) }, [pathname])

  const openQuickAdd = useCallback(() => {
    haptic('light')
    setQuickAddInitial(null)
    setMoreOpen(false)
    setQuickAddOpen(true)
  }, [])
  const closeQuickAdd = useCallback(() => setQuickAddOpen(false), [])
  const closeMore = useCallback(() => setMoreOpen(false), [])

  // Tapping the tab you are already on scrolls back to the top, as on iOS.
  const onTabClick = (e: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (pathname !== href) return
    e.preventDefault()
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })
  }

  const onPrimary = PRIMARY_HREFS.some((href) => isNavActive(pathname, href))

  return (
    <>
      {/* Phones / tablets: floating dock */}
      <nav
        aria-label="Primary"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-50 lg:hidden"
        style={{
          paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 10px)',
          paddingLeft: 'calc(env(safe-area-inset-left, 0px) + 12px)',
          paddingRight: 'calc(env(safe-area-inset-right, 0px) + 12px)',
        }}
      >
        <div
          className="pointer-events-auto mx-auto flex max-w-[420px] items-center justify-between
                     rounded-[26px] border border-white/10 px-1.5 py-1.5
                     shadow-[0_18px_40px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.07)]"
          style={{ background: 'linear-gradient(180deg, rgba(22,44,66,0.98), rgba(10,22,36,0.98))' }}
        >
          {TABS.map((tab) => {
            if (tab.kind === 'add') {
              return (
                <button
                  key="add"
                  type="button"
                  aria-label="Quick add"
                  aria-haspopup="dialog"
                  onClick={openQuickAdd}
                  className="group relative -mt-7 flex h-14 w-16 flex-shrink-0 items-center justify-center rounded-[22px]"
                >
                  <span
                    className="flex h-14 w-14 items-center justify-center rounded-[20px]
                               bg-gradient-to-b from-[#E8C547] to-[#B8922A]
                               ring-[5px] ring-[#0a1622]
                               shadow-[0_10px_24px_rgba(201,162,39,0.35),inset_0_1.5px_0_rgba(255,255,255,0.4)]
                               transition-transform duration-150 ease-out
                               group-active:scale-90"
                  >
                    <Plus size={24} className="text-[#0b1a2b] stroke-[2.5]" aria-hidden />
                  </span>
                </button>
              )
            }

            if (tab.kind === 'more') {
              const active = moreOpen || !onPrimary
              return (
                <button
                  key="more"
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={moreOpen}
                  onClick={() => { haptic('light'); setMoreOpen(true) }}
                  className={tabClass(active)}
                >
                  <TabInner icon={LayoutGrid} label="More" active={active} />
                </button>
              )
            }

            const active = isNavActive(pathname, tab.href)
            return (
              <Link
                key={tab.href}
                href={tab.href}
                prefetch
                aria-current={active ? 'page' : undefined}
                onClick={(e) => onTabClick(e, tab.href)}
                className={tabClass(active)}
              >
                <TabInner icon={tab.icon} label={tab.label} active={active} />
              </Link>
            )
          })}
        </div>
      </nav>

      {/* Desktop: left sidebar (width = --sidebar-w, 15rem) */}
      <nav
        aria-label="Primary"
        className="fixed inset-y-0 left-0 z-50 hidden w-60 flex-col border-r border-white/[0.08] lg:flex"
        style={{ background: 'linear-gradient(180deg, rgba(18,36,56,0.92), rgba(9,20,33,0.96))' }}
      >
        <div className="flex-shrink-0 px-3 pb-3 pt-5">
          <Link href="/dashboard" prefetch className="mb-5 flex items-center gap-3 rounded-xl px-2 py-1.5">
            <Image
              src="/icons/icon-192.png"
              alt=""
              width={36}
              height={36}
              unoptimized
              className="h-9 w-9 rounded-[10px]"
            />
            <span className="font-display text-lg font-bold tracking-tight text-foreground">NAFS</span>
          </Link>

          <button
            type="button"
            onClick={openQuickAdd}
            aria-haspopup="dialog"
            className="btn btn-gold w-full"
          >
            <Plus size={18} className="stroke-[2.5]" aria-hidden />
            Quick add
          </button>

          <Link
            href="/search"
            prefetch
            aria-keyshortcuts="Control+K Meta+K"
            aria-current={isNavActive(pathname, '/search') ? 'page' : undefined}
            className={cn(
              'mt-2 flex min-h-[44px] items-center gap-2.5 rounded-xl border px-3 text-sm transition-colors duration-150',
              isNavActive(pathname, '/search')
                ? 'border-gold/40 bg-gold/[0.1] text-gold'
                : 'border-white/[0.08] bg-white/[0.04] text-muted-foreground hover:bg-white/[0.07] hover:text-foreground',
            )}
          >
            <Search size={17} aria-hidden />
            <span className="flex-1">Search</span>
            <kbd className="rounded-md border border-white/10 px-1.5 py-0.5 font-sans text-[10px] font-medium text-muted-foreground">
              Ctrl K
            </kbd>
          </Link>
        </div>

        <div className="scrollbar-hide min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-5">
          {sections.map((section) => (
            <SidebarSection key={section.id} section={section} pathname={pathname} />
          ))}
        </div>
      </nav>

      {/* Phones: every area of the app, grouped */}
      <Sheet open={moreOpen} onClose={closeMore} title="All of NAFS" className="sm:max-w-lg">
        <Link href="/search" prefetch onClick={closeMore} className="log-input mb-4 flex items-center gap-3 text-muted-foreground">
          <Search size={18} aria-hidden className="flex-shrink-0" />
          <span className="truncate">Search habits, tasks, goals...</span>
        </Link>

        <div className="flex flex-col gap-4">
          {sections.map((section) => (
            <section key={section.id} aria-labelledby={`more-${section.id}`}>
              <h3 id={`more-${section.id}`} className="section-header mb-1.5 px-1">{section.title}</h3>
              <ul className="grid grid-cols-4 gap-1">
                {section.items
                  .filter((item) => item.href !== '/search')
                  .map((item) => {
                    const Icon = item.icon
                    const active = isNavActive(pathname, item.href)
                    return (
                      <li key={item.href} className="min-w-0">
                        <Link
                          href={item.href}
                          prefetch={false}
                          onClick={closeMore}
                          aria-current={active ? 'page' : undefined}
                          className="nav-tile"
                        >
                          <span className={cn('icon-tile h-11 w-11', active && 'icon-tile-gold')} aria-hidden>
                            <Icon size={20} strokeWidth={1.9} />
                          </span>
                          <span className="line-clamp-2 w-full break-words">{item.label}</span>
                        </Link>
                      </li>
                    )
                  })}
              </ul>
            </section>
          ))}
        </div>
      </Sheet>

      <QuickAddSheet open={quickAddOpen} initial={quickAddInitial} onClose={closeQuickAdd} />
    </>
  )
}

function SidebarSection({ section, pathname }: { section: NavSection; pathname: string }) {
  const items = section.items.filter((item) => item.href !== '/search')
  if (items.length === 0) return null
  return (
    <div className="mt-4 first:mt-1">
      <p className="section-header mb-1 px-3">{section.title}</p>
      <ul className="flex flex-col gap-0.5">
        {items.map((item) => {
          const Icon = item.icon
          const active = isNavActive(pathname, item.href)
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex min-h-[40px] items-center gap-3 rounded-xl px-3 text-sm transition-colors duration-150',
                  active
                    ? 'bg-gold/[0.12] font-semibold text-gold'
                    : 'font-medium text-muted-foreground hover:bg-white/[0.06] hover:text-foreground active:bg-white/10',
                )}
              >
                {active && (
                  <span aria-hidden className="absolute inset-y-2.5 left-0 w-[3px] rounded-full bg-gold" />
                )}
                <Icon size={18} strokeWidth={active ? 2.3 : 1.8} aria-hidden />
                <span className="truncate">{item.label}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
