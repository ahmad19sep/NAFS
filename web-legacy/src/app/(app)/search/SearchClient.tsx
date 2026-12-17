'use client'

import {
  useCallback, useEffect, useMemo, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent,
} from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertTriangle, ArrowUpRight, ChevronRight, History, Search, SearchX, Sparkles, Wand2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { createClient } from '@/lib/supabase/client'
import { useDeenEnabled } from '@/hooks/useDeenEnabled'
import { useOnRefresh } from '@/components/ui/PullToRefresh'
import EmptyState from '@/components/ui/EmptyState'
import { QUICK_ADD_EVENT, openQuickAdd } from '@/lib/quick-add'
import {
  GROUPS, fetchIndex, foldQuery, matchRanges, searchEntries, staticEntries,
  type Entry, type Folded, type GroupId, type ResultGroup, type SearchIndex,
} from './search-index'

const STORAGE_KEY = 'nafs:search'
const MAX_RECENTS = 8
const GROUP_PREVIEW = 5   // rows per group before "Show all"
const GROUP_MAX = 50      // rows per group once expanded
const DEBOUNCE_MS = 120
const IDLE_ACTIONS = 6

// Kept for the life of the tab so coming back to search is instant; it is
// refreshed in the background on every visit. Only ever written in the browser.
let cached: ({ userId: string } & SearchIndex) | null = null

function readRecents(): string[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    const list = (parsed as { recent?: unknown } | null)?.recent
    if (!Array.isArray(list)) return []
    return list.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).slice(0, MAX_RECENTS)
  } catch {
    return []
  }
}

function writeRecents(recent: string[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ recent }))
  } catch {
    /* private mode or full storage: recents simply do not persist */
  }
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

type Filter = GroupId | 'all'

export default function SearchClient() {
  const router = useRouter()
  const deenEnabled = useDeenEnabled()

  const inputRef = useRef<HTMLInputElement>(null)
  const debounceRef = useRef<number | undefined>(undefined)
  const urlRef = useRef<number | undefined>(undefined)
  const keyboardNavRef = useRef(false)
  const requestRef = useRef(0)

  const [query, setQuery] = useState('')        // what the field shows
  const [applied, setApplied] = useState('')    // what the results reflect (debounced)
  const [filter, setFilter] = useState<Filter>('all')
  const [expanded, setExpanded] = useState<Partial<Record<GroupId, boolean>>>({})
  const [cursor, setCursor] = useState({ key: '', index: 0 })
  const [recents, setRecents] = useState<string[]>([])

  const [index, setIndex] = useState<Entry[]>([])
  const [failed, setFailed] = useState<string[]>([])
  const [loading, setLoading] = useState(true)

  /* ---------------- data ---------------- */

  const load = useCallback(async () => {
    const request = ++requestRef.current
    const current = () => request === requestRef.current
    try {
      const supabase = createClient()
      const { data } = await supabase.auth.getSession()
      const userId = data.session?.user.id
      if (!current()) return
      if (!userId) {
        setIndex([])
        setFailed(GROUPS.slice(0, 5).map((g) => g.noun[1]))
        setLoading(false)
        return
      }
      if (cached?.userId === userId) {
        setIndex(cached.entries)
        setFailed(cached.failed)
        setLoading(false)
      }
      const fresh = await fetchIndex(userId)
      if (!current()) return
      // A source that failed this time keeps what it had from the last good load.
      const previous = cached?.userId === userId ? cached : null
      const kept = previous
        ? previous.entries.filter((e) => fresh.failed.includes(GROUPS.find((g) => g.id === e.group)?.noun[1] ?? ''))
        : []
      const entries = [...fresh.entries, ...kept]
      if (fresh.failed.length < 5) cached = { userId, entries, failed: fresh.failed }
      setIndex(entries)
      setFailed(fresh.failed)
    } catch {
      if (!current()) return
      setFailed(GROUPS.slice(0, 5).map((g) => g.noun[1]))
    } finally {
      if (current()) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const requests = requestRef
    void load()
    // Invalidate whatever is still in flight when the screen goes away.
    return () => { requests.current += 1 }
  }, [load])

  useOnRefresh(load)

  /* ---------------- query plumbing ---------------- */

  const syncUrl = useCallback((value: string) => {
    try {
      const q = value.trim()
      const url = q ? `/search?q=${encodeURIComponent(q)}` : '/search'
      if (window.location.pathname !== '/search') return
      if (window.location.pathname + window.location.search === url) return
      window.history.replaceState(window.history.state, '', url)
    } catch {
      /* Safari rate-limits replaceState; the URL is only a convenience */
    }
  }, [])

  const apply = useCallback((value: string) => {
    setApplied(value)
    setExpanded({})
    setCursor({ key: '', index: 0 })
    window.clearTimeout(urlRef.current)
    urlRef.current = window.setTimeout(() => syncUrl(value), 400)
  }, [syncUrl])

  const change = useCallback((value: string, immediate = false) => {
    setQuery(value)
    window.clearTimeout(debounceRef.current)
    if (immediate || value.trim() === '') apply(value)
    else debounceRef.current = window.setTimeout(() => apply(value), DEBOUNCE_MS)
  }, [apply])

  // Restore the query from the URL (back from a result), load recents, focus.
  useEffect(() => {
    setRecents(readRecents())
    let initial = ''
    try {
      initial = new URLSearchParams(window.location.search).get('q')?.slice(0, 120) ?? ''
    } catch {
      /* ignore a malformed URL */
    }
    if (initial) {
      setQuery(initial)
      setApplied(initial)
    }
    const input = inputRef.current
    if (input) {
      input.focus({ preventScroll: true })
      if (initial) window.requestAnimationFrame(() => input.select())
    }
    return () => {
      window.clearTimeout(debounceRef.current)
      window.clearTimeout(urlRef.current)
    }
  }, [])

  // "/" focuses the field; Ctrl/Cmd+K (which brings you here from elsewhere)
  // re-focuses it instead of navigating to the screen you are already on.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const input = inputRef.current
      if (!input) return
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        e.stopPropagation()
        input.focus()
        input.select()
        return
      }
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditable(e.target)) {
        if (document.querySelector('.modal-overlay')) return
        e.preventDefault()
        input.focus()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  /* ---------------- results ---------------- */

  const statics = useMemo(() => staticEntries(deenEnabled), [deenEnabled])
  const trimmed = applied.trim()
  const { text: foldedQuery, tokens } = useMemo(() => foldQuery(trimmed), [trimmed])
  const searching = tokens.length > 0

  const groups = useMemo<ResultGroup[]>(() => {
    if (!searching) {
      // Nothing typed: offer the things people come here to do.
      const actions = statics.filter((e) => e.group === 'action').slice(0, IDLE_ACTIONS)
      const sections = statics.filter((e) => e.group === 'section')
      return [
        { id: 'action', label: 'Quick actions', items: actions, best: 0 },
        { id: 'section', label: 'Go to', items: sections, best: 0 },
      ]
    }
    return searchEntries([...index, ...statics], trimmed)
  }, [searching, statics, index, trimmed])

  const total = useMemo(() => groups.reduce((n, g) => n + g.items.length, 0), [groups])
  const activeFilter: Filter = searching && groups.some((g) => g.id === filter) ? filter : 'all'

  const shown = useMemo(() => {
    const list = activeFilter === 'all' ? groups : groups.filter((g) => g.id === activeFilter)
    return list.map((g) => {
      const open = activeFilter !== 'all' || expanded[g.id] === true
      const limit = open ? GROUP_MAX : GROUP_PREVIEW
      return { ...g, visible: g.items.slice(0, limit), open }
    })
  }, [groups, activeFilter, expanded])

  const flat = useMemo(() => shown.flatMap((g) => g.visible), [shown])
  const viewKey = `${foldedQuery}|${activeFilter}`
  const activeIndex = flat.length === 0
    ? -1
    : cursor.key === viewKey ? Math.min(cursor.index, flat.length - 1) : 0
  // Idle suggestions are not "selected" until the arrow keys are used.
  const highlightIndex = searching || cursor.key === viewKey ? activeIndex : -1
  const activeEntry = highlightIndex >= 0 ? flat[highlightIndex] : undefined
  const activeDomId = activeEntry ? `sr-${activeEntry.id}` : undefined

  useEffect(() => {
    if (!keyboardNavRef.current) return
    keyboardNavRef.current = false
    if (activeDomId) document.getElementById(activeDomId)?.scrollIntoView({ block: 'nearest' })
  }, [activeDomId])

  const counts = useMemo(() => {
    const map = new Map<GroupId, number>()
    // Milestones live in the goals group but are not goals themselves.
    for (const e of index) if (!e.id.startsWith('milestone-')) map.set(e.group, (map.get(e.group) ?? 0) + 1)
    return GROUPS.flatMap((g) => {
      const n = map.get(g.id) ?? 0
      return n > 0 ? [`${n} ${g.noun[n === 1 ? 0 : 1]}`] : []
    })
  }, [index])

  /* ---------------- actions ---------------- */

  const remember = useCallback(() => {
    const q = query.trim().replace(/\s+/g, ' ')
    window.clearTimeout(urlRef.current)
    syncUrl(q)
    if (q.length < 2) return
    setRecents((prev) => {
      const next = [q, ...prev.filter((r) => r.toLowerCase() !== q.toLowerCase())].slice(0, MAX_RECENTS)
      writeRecents(next)
      return next
    })
  }, [query, syncUrl])

  const runEntry = useCallback((entry: Entry) => {
    if (entry.run === 'quick-add') window.dispatchEvent(new CustomEvent(QUICK_ADD_EVENT))
    else if (entry.run === 'plan') openQuickAdd({ mode: 'plan' })
  }, [])

  const activate = useCallback((entry: Entry) => {
    remember()
    if (entry.href) router.push(entry.href)
    else runEntry(entry)
  }, [remember, router, runEntry])

  const move = (delta: number) => {
    if (flat.length === 0) return
    keyboardNavRef.current = true
    const from = highlightIndex < 0 ? (delta > 0 ? -1 : 0) : highlightIndex
    setCursor({ key: viewKey, index: (from + delta + flat.length) % flat.length })
  }

  const onInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
    else if (e.key === 'Enter') {
      // Flush a pending debounce so Enter acts on what is actually typed.
      if (query !== applied) { e.preventDefault(); change(query, true); return }
      if (activeEntry) { e.preventDefault(); activate(activeEntry) }
    } else if (e.key === 'Escape') {
      if (query) { e.preventDefault(); change('', true) }
      else e.currentTarget.blur()
    }
  }

  const clearRecents = () => {
    setRecents([])
    writeRecents([])
    inputRef.current?.focus()
  }

  const pickRecent = (value: string) => {
    change(value, true)
    inputRef.current?.focus()
  }

  const onRowPointer = (i: number) => {
    if (cursor.key !== viewKey || cursor.index !== i) setCursor({ key: viewKey, index: i })
  }

  /* ---------------- render ---------------- */

  const listIds = shown.map((g) => `sr-list-${g.id}`).join(' ')
  const pendingData = loading && index.length === 0
  const noResults = searching && total === 0 && !pendingData
  let rowIndex = 0

  return (
    <div className="page-shell">
      <div className="page-sticky -mx-4 px-4 md:-mx-6 md:px-6 lg:-mx-8 lg:px-8">
        <h1 className="sr-only">Search</h1>
        <div role="search" className="relative">
          <Search
            size={18}
            aria-hidden
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <input
            ref={inputRef}
            type="text"
            inputMode="search"
            enterKeyHint="go"
            autoFocus
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={120}
            role="combobox"
            aria-label="Search NAFS"
            aria-autocomplete="list"
            aria-expanded={flat.length > 0}
            aria-controls={listIds || undefined}
            aria-activedescendant={activeDomId}
            placeholder="Search NAFS"
            value={query}
            onChange={(e) => change(e.target.value)}
            onKeyDown={onInputKeyDown}
            className="log-input pl-11 pr-12"
          />
          {query !== '' && (
            <div className="absolute inset-y-0 right-0.5 flex items-center">
              <button
                type="button"
                aria-label="Clear search"
                className="icon-btn"
                onClick={() => { change('', true); inputRef.current?.focus() }}
              >
                <X size={18} aria-hidden />
              </button>
            </div>
          )}
        </div>

        {searching && groups.length > 1 && (
          <div
            role="group"
            aria-label="Filter results"
            className="scroll-x -mx-4 mt-2.5 px-4 md:-mx-6 md:px-6 lg:-mx-8 lg:px-8"
          >
            <button
              type="button"
              className="chip min-h-[44px]"
              aria-pressed={activeFilter === 'all'}
              onClick={() => setFilter('all')}
            >
              All <span className="tabular-nums opacity-70">{total}</span>
            </button>
            {groups.map((g) => (
              <button
                key={g.id}
                type="button"
                className="chip min-h-[44px]"
                aria-pressed={activeFilter === g.id}
                onClick={() => setFilter(g.id)}
              >
                {g.label} <span className="tabular-nums opacity-70">{g.items.length}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <p className="sr-only" role="status" aria-live="polite">
        {searching && !pendingData ? (total === 0 ? 'No results' : `${total} ${total === 1 ? 'result' : 'results'}`) : ''}
      </p>

      <div className="page-stack pt-4">
        {failed.length > 0 && !loading && (
          <div className="notice notice-error" role="alert">
            <AlertTriangle size={18} aria-hidden className="mt-0.5 flex-shrink-0" />
            <div className="min-w-0 flex-1">
              <p>
                {failed.length >= 5
                  ? 'Your items could not be loaded.'
                  : `Your ${joinList(failed)} could not be loaded.`}
                {' '}Actions and screens still work.
              </p>
              <button type="button" className="btn btn-secondary mt-2.5" onClick={() => { setLoading(true); void load() }}>
                Try again
              </button>
            </div>
          </div>
        )}

        {!searching && recents.length > 0 && (
          <section aria-labelledby="search-recent">
            <div className="section-row">
              <h2 id="search-recent" className="section-header">Recent</h2>
              <button type="button" className="btn btn-ghost -mr-3 px-3 text-[13px]" onClick={clearRecents}>
                Clear
              </button>
            </div>
            <div className="scroll-x -mx-4 px-4 md:mx-0 md:flex-wrap md:px-0">
              {recents.map((r) => (
                <button
                  key={r}
                  type="button"
                  className="chip min-h-[44px] max-w-[70vw] md:max-w-xs"
                  aria-label={`Search again for ${r}`}
                  onClick={() => pickRecent(r)}
                >
                  <History size={14} aria-hidden className="flex-shrink-0" />
                  <span className="truncate">{r}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {noResults ? (
          <EmptyState
            icon={<SearchX size={24} />}
            title={<span className="[overflow-wrap:anywhere]">No results for &ldquo;{trimmed}&rdquo;</span>}
            description="Check the spelling or try a shorter word. You can also turn it into a plan."
            action={(
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  className="btn btn-gold"
                  onClick={() => openQuickAdd({ mode: 'plan', planMode: 'plan', intent: trimmed })}
                >
                  <Wand2 size={16} aria-hidden />
                  Plan it with AI
                </button>
                <Link href="/coach" className="btn btn-secondary">
                  <Sparkles size={16} aria-hidden />
                  Ask the coach
                </Link>
              </div>
            )}
          />
        ) : (
          <div className={cn(shown.length > 1 && 'lg:columns-2 lg:gap-5')}>
            {shown.map((g) => {
              const hidden = g.items.length - g.visible.length
              return (
                <section key={g.id} aria-labelledby={`sr-head-${g.id}`} className="mb-4 break-inside-avoid md:mb-5">
                  <div className="section-row">
                    <h2 id={`sr-head-${g.id}`} className="section-header">{g.label}</h2>
                    {searching && (
                      <span className="text-[11px] font-medium tabular-nums text-muted-foreground">{g.items.length}</span>
                    )}
                  </div>
                  <div className="nafs-card overflow-hidden">
                    <div id={`sr-list-${g.id}`} role="listbox" aria-labelledby={`sr-head-${g.id}`} className="list-group">
                      {g.visible.map((entry) => {
                        const i = rowIndex++
                        return (
                          <ResultRow
                            key={entry.id}
                            entry={entry}
                            tokens={tokens}
                            active={i === highlightIndex}
                            onPointer={() => onRowPointer(i)}
                            onOpen={remember}
                            onRun={activate}
                          />
                        )
                      })}
                    </div>
                    {hidden > 0 && (
                      g.open ? (
                        <p className="border-t border-white/[0.06] px-4 py-3 text-xs text-muted-foreground">
                          Showing the first {g.visible.length} of {g.items.length}. Keep typing to narrow it down.
                        </p>
                      ) : (
                        <button
                          type="button"
                          className="flex min-h-[48px] w-full items-center justify-center border-t border-white/[0.06] px-4 text-[13px] font-semibold text-gold transition-colors duration-150 active:bg-white/[0.06]"
                          onClick={() => setExpanded((prev) => ({ ...prev, [g.id]: true }))}
                        >
                          Show all {g.items.length}
                        </button>
                      )
                    )}
                  </div>
                </section>
              )
            })}

            {searching && pendingData && (
              <section aria-hidden className="mb-4 break-inside-avoid">
                <div className="section-row"><div className="skeleton skeleton-text w-20" /></div>
                <div className="nafs-card list-group">
                  {[0, 1, 2].map((k) => (
                    <div key={k} className="list-row">
                      <div className="skeleton h-10 w-10 flex-shrink-0 rounded-xl" />
                      <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <div className="skeleton skeleton-text w-2/3" />
                        <div className="skeleton skeleton-text w-1/3" />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {!noResults && (
          <div className="flex flex-col items-center gap-2 px-2 pb-2 text-center text-xs leading-relaxed text-muted-foreground">
            {pendingData ? (
              <p role="status">Loading your habits, tasks and goals</p>
            ) : !searching && counts.length > 0 ? (
              <p>Searching {joinList(counts)}</p>
            ) : !searching && failed.length === 0 ? (
              <p>Add a habit, task or goal and it will show up here.</p>
            ) : null}
            <p className="hidden items-center gap-1.5 lg:flex" aria-hidden>
              <Kbd>↑</Kbd><Kbd>↓</Kbd> to move
              <span className="mx-1 opacity-40">·</span>
              <Kbd>Enter</Kbd> to open
              <span className="mx-1 opacity-40">·</span>
              <Kbd>Esc</Kbd> to clear
              <span className="mx-1 opacity-40">·</span>
              <Kbd>/</Kbd> to search
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-sans text-[10px] font-medium text-muted-foreground">
      {children}
    </kbd>
  )
}

function Highlight({ text, folded, tokens }: { text: string; folded: Folded; tokens: string[] }) {
  if (tokens.length === 0) return <>{text}</>
  const ranges = matchRanges(folded, tokens)
  if (ranges.length === 0) return <>{text}</>
  const parts: React.ReactNode[] = []
  let at = 0
  ranges.forEach(([from, to], k) => {
    if (from > at) parts.push(text.slice(at, from))
    parts.push(
      <mark key={k} className="rounded-[3px] bg-gold/25 text-inherit">{text.slice(from, to)}</mark>,
    )
    at = to
  })
  if (at < text.length) parts.push(text.slice(at))
  return <>{parts}</>
}

const BADGE_TONE = { gold: 'badge-gold', green: 'badge-green', red: 'badge-red' } as const

interface ResultRowProps {
  entry: Entry
  tokens: string[]
  active: boolean
  onPointer: () => void
  /** A link result was opened (navigation is the link's own). */
  onOpen: () => void
  /** A result that does something instead of navigating. */
  onRun: (entry: Entry) => void
}

function ResultRow({ entry, tokens, active, onPointer, onOpen, onRun }: ResultRowProps) {
  const Icon = entry.icon
  const className = cn('list-row scroll-mb-28 scroll-mt-36', active && 'bg-white/[0.07]')
  const body = (
    <>
      <span className={cn('icon-tile', entry.group === 'action' && 'icon-tile-gold')} aria-hidden>
        {entry.emoji
          ? <span className="text-lg leading-none">{entry.emoji}</span>
          : <Icon size={18} strokeWidth={1.9} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="list-row-title block">
          <Highlight text={entry.title} folded={entry.fTitle} tokens={tokens} />
        </span>
        <span className="list-row-sub block">
          <Highlight text={entry.sub} folded={entry.fSub} tokens={tokens} />
        </span>
      </span>
      {entry.badge && (
        <span className={cn('badge flex-shrink-0', entry.badge.tone && BADGE_TONE[entry.badge.tone])}>
          {entry.badge.text}
        </span>
      )}
      {entry.href
        ? <ChevronRight size={16} aria-hidden className="flex-shrink-0 text-muted-foreground/60" />
        : <ArrowUpRight size={16} aria-hidden className="flex-shrink-0 text-muted-foreground/60" />}
    </>
  )

  // Only react to a real mouse: a touch tap also fires mousemove.
  const onMouseMove = (e: ReactMouseEvent) => {
    if (e.movementX !== 0 || e.movementY !== 0) onPointer()
  }

  if (entry.href) {
    return (
      <Link
        id={`sr-${entry.id}`}
        href={entry.href}
        role="option"
        aria-selected={active}
        className={className}
        onClick={onOpen}
        onMouseMove={onMouseMove}
      >
        {body}
      </Link>
    )
  }
  return (
    <button
      id={`sr-${entry.id}`}
      type="button"
      role="option"
      aria-selected={active}
      className={className}
      onClick={() => onRun(entry)}
      onMouseMove={onMouseMove}
    >
      {body}
    </button>
  )
}
