'use client'

import { useCallback, useEffect, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Home, BarChart3, Sparkles, User, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import QuickAddSheet from './QuickAddSheet'
import { QUICK_ADD_EVENT, type QuickAddIntent } from '@/lib/quick-add'

const TABS = [
  { href: '/dashboard', icon: Home,       label: 'Home' },
  { href: '/history',   icon: BarChart3,  label: 'History' },
  { href: null,         icon: Plus,       label: 'Add' },          // center FAB
  { href: '/coach',     icon: Sparkles,   label: 'Coach' },
  { href: '/profile',   icon: User,       label: 'Profile' },
] as const

export default function BottomNav() {
  const pathname = usePathname()
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  // Set when a card or the coach opens the sheet with a starting point;
  // cleared when the + button opens it plain.
  const [quickAddInitial, setQuickAddInitial] = useState<QuickAddIntent | null>(null)

  useEffect(() => {
    const onOpen = (e: Event) => {
      setQuickAddInitial((e as CustomEvent<QuickAddIntent>).detail ?? null)
      setQuickAddOpen(true)
    }
    window.addEventListener(QUICK_ADD_EVENT, onOpen)
    return () => window.removeEventListener(QUICK_ADD_EVENT, onOpen)
  }, [])

  const openQuickAdd = useCallback(() => {
    setQuickAddInitial(null)
    setQuickAddOpen(true)
  }, [])
  const closeQuickAdd = useCallback(() => setQuickAddOpen(false), [])

  const isActive = (href: string) => pathname === href || pathname.startsWith(href + '/')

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
            const Icon = tab.icon

            if (tab.href === null) {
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

            const active = isActive(tab.href)
            return (
              <Link
                key={tab.href}
                href={tab.href}
                prefetch
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'group relative flex min-h-[52px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-[20px]',
                  'transition-colors duration-150',
                  active ? 'text-gold' : 'text-muted-foreground active:text-foreground'
                )}
              >
                {/* Active pill / pressed feedback */}
                <span
                  aria-hidden
                  className={cn(
                    'pointer-events-none absolute inset-x-1 inset-y-0 rounded-[18px] transition-colors duration-150',
                    active ? 'bg-gold/[0.12]' : 'bg-transparent group-active:bg-white/[0.07]'
                  )}
                />
                <Icon
                  size={21}
                  strokeWidth={active ? 2.3 : 1.8}
                  aria-hidden
                  className="relative transition-transform duration-150 ease-out group-active:scale-90"
                />
                <span className={cn('relative text-[10.5px] leading-none', active ? 'font-semibold' : 'font-medium')}>
                  {tab.label}
                </span>
              </Link>
            )
          })}
        </div>
      </nav>

      {/* Desktop: left sidebar (width = --sidebar-w, 15rem) */}
      <nav
        aria-label="Primary"
        className="fixed inset-y-0 left-0 z-50 hidden w-60 flex-col border-r border-white/[0.08] px-3 py-5 lg:flex"
        style={{ background: 'linear-gradient(180deg, rgba(18,36,56,0.92), rgba(9,20,33,0.96))' }}
      >
        <Link href="/dashboard" prefetch className="mb-6 flex items-center gap-3 rounded-xl px-2 py-1.5">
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
          className="btn btn-gold mb-5 w-full"
        >
          <Plus size={18} className="stroke-[2.5]" aria-hidden />
          Quick add
        </button>

        <ul className="flex flex-col gap-1">
          {TABS.map((tab) => {
            if (tab.href === null) return null
            const Icon = tab.icon
            const active = isActive(tab.href)
            return (
              <li key={tab.href}>
                <Link
                  href={tab.href}
                  prefetch
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'relative flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm transition-colors duration-150',
                    active
                      ? 'bg-gold/[0.12] font-semibold text-gold'
                      : 'font-medium text-muted-foreground hover:bg-white/[0.06] hover:text-foreground active:bg-white/10'
                  )}
                >
                  {active && (
                    <span aria-hidden className="absolute inset-y-2.5 left-0 w-[3px] rounded-full bg-gold" />
                  )}
                  <Icon size={19} strokeWidth={active ? 2.3 : 1.8} aria-hidden />
                  {tab.label}
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>

      <QuickAddSheet open={quickAddOpen} initial={quickAddInitial} onClose={closeQuickAdd} />
    </>
  )
}
