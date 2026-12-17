'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bug, Lightbulb, Plus, Check, Trash2, Copy, Loader2,
  Undo2, CircleCheck, ChevronRight, MapPin, CircleSlash,
} from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import Segmented from '@/components/ui/Segmented'
import Sheet from '@/components/ui/Sheet'
import SwipeRow from '@/components/ui/SwipeRow'
import { useToast } from '@/components/ui/Toast'
import { haptic } from '@/components/ui/haptic'
import { navItems } from '@/components/ui/nav'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import {
  formatNotesForHandoff, ageLabel, KIND_LABEL,
  type AppNote, type NoteKind, type NoteStatus,
} from '@/lib/app-notes'

/**
 * Bugs and ideas about the app itself.
 *
 * Written in the moment it happens, read when the next update is planned.
 * The list is optimistic on every change — a capture tool that makes you wait
 * is a capture tool you stop using — and rolls back if the write fails, so it
 * never shows something that was not saved.
 */

interface Props {
  userId: string
  initialNotes: AppNote[]
}

type Tab = 'open' | 'done'
type KindFilter = 'all' | NoteKind

const DRAFT_KEY = 'nafs:improve-draft'
/** How long a deleted note can still be brought back. */
const UNDO_MS = 6000

/** One-tap answers to "where did you see it?" — the app's own screens. */
const PLACES = navItems(true)
  .filter((i) => i.href !== '/improve' && i.href !== '/search')
  .map((i) => i.label)

const KIND_OPTIONS = [
  { value: 'bug' as const, label: 'Something broke', icon: <Bug size={15} aria-hidden /> },
  { value: 'idea' as const, label: 'An idea', icon: <Lightbulb size={15} aria-hidden /> },
]

function byNewest(a: AppNote, b: AppNote) {
  return a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0
}

function KindTile({ kind, muted }: { kind: NoteKind; muted?: boolean }) {
  return (
    <span
      className={cn(
        'flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl border',
        muted
          ? 'border-white/10 bg-white/[0.05] text-muted-foreground'
          : kind === 'bug'
            ? 'border-red-400/25 bg-red-500/10 text-red-300'
            : 'border-gold/25 bg-gold/10 text-gold',
      )}
      aria-hidden
    >
      {kind === 'bug' ? <Bug size={17} /> : <Lightbulb size={17} />}
    </span>
  )
}

export default function ImproveClient({ userId, initialNotes }: Props) {
  const supabase = useMemo(() => createClient(), [])
  const toast = useToast()
  const [notes, setNotes] = useState<AppNote[]>(initialNotes)
  const [tab, setTab] = useState<Tab>('open')
  const [kindFilter, setKindFilter] = useState<KindFilter>('all')

  const [kind, setKind] = useState<NoteKind>('bug')
  const [title, setTitle] = useState('')
  const [detail, setDetail] = useState('')
  const [where, setWhere] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [openId, setOpenId] = useState<string | null>(null)
  // Kept after closing so the sheet has content while it slides away.
  const [lastOpen, setLastOpen] = useState<AppNote | null>(null)
  const closeDetail = useCallback(() => setOpenId(null), [])

  // ---- Draft: a half-written note survives leaving the screen ----
  const draftLoaded = useRef(false)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_KEY)
      if (raw) {
        const d = JSON.parse(raw) as Partial<Record<'kind' | 'title' | 'detail' | 'where', string>>
        if (d.kind === 'bug' || d.kind === 'idea') setKind(d.kind)
        if (typeof d.title === 'string') setTitle(d.title.slice(0, 200))
        if (typeof d.detail === 'string') setDetail(d.detail.slice(0, 2000))
        if (typeof d.where === 'string') setWhere(d.where.slice(0, 80))
      }
    } catch {}
    draftLoaded.current = true
  }, [])
  useEffect(() => {
    if (!draftLoaded.current) return
    try {
      if (title || detail || where) {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ kind, title, detail, where }))
      } else {
        localStorage.removeItem(DRAFT_KEY)
      }
    } catch {}
  }, [kind, title, detail, where])

  // ---- Deletes wait out the Undo window before they reach the database ----
  const pendingDeletes = useRef(new Map<string, { timer: number; commit: () => void }>())
  useEffect(() => {
    const pending = pendingDeletes.current
    const flush = () => {
      pending.forEach((p) => { window.clearTimeout(p.timer); p.commit() })
      pending.clear()
    }
    const onHide = () => { if (document.visibilityState === 'hidden') flush() }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', flush)
      flush() // leaving the screen: nothing left to undo, so make it real
    }
  }, [])

  const open = useMemo(() => notes.filter((n) => n.status === 'open'), [notes])
  const closed = useMemo(() => notes.filter((n) => n.status !== 'open'), [notes])
  const inTab = tab === 'open' ? open : closed
  const bugsInTab = inTab.filter((n) => n.kind === 'bug').length
  const ideasInTab = inTab.length - bugsInTab
  const mixed = bugsInTab > 0 && ideasInTab > 0
  const activeKind: KindFilter = mixed ? kindFilter : 'all'
  const shown = activeKind === 'all' ? inTab : inTab.filter((n) => n.kind === activeKind)

  const openNote = openId ? notes.find((n) => n.id === openId) ?? null : null
  const sheetNote = openNote ?? lastOpen

  function showDetail(n: AppNote) {
    setLastOpen(n)
    setOpenId(n.id)
  }

  async function add() {
    const t = title.trim()
    if (!t || saving) return
    setSaving(true); setError(null)
    try {
      const { data, error: err } = await supabase
        .from('app_notes')
        .insert({
          user_id: userId,
          kind,
          title: t.slice(0, 200),
          detail: detail.trim() ? detail.trim().slice(0, 2000) : null,
          where_seen: where.trim() ? where.trim().slice(0, 80) : null,
        })
        .select('id, kind, title, detail, where_seen, status, created_at, resolved_at')
        .single()
      if (err) throw new Error(err.message)
      setNotes((p) => [data as AppNote, ...p])
      setTitle(''); setDetail(''); setWhere('')
      setTab('open')
      haptic('success')
      toast.success(kind === 'bug' ? 'Bug noted' : 'Idea noted')
    } catch (e: any) {
      setError(
        /relation .* does not exist/i.test(e?.message ?? '')
          ? 'The notes table is missing — run supabase/app_notes.sql once.'
          : (e?.message || 'Could not save that.')
      )
    } finally {
      setSaving(false)
    }
  }

  /** Optimistic status change; rolls this one note back if the write fails. */
  async function setStatus(note: AppNote, status: NoteStatus, announce = true) {
    if (note.status === status) return
    const previous = { status: note.status, resolved_at: note.resolved_at }
    const resolved_at = status === 'open' ? null : new Date().toISOString()
    setNotes((p) => p.map((n) => (n.id === note.id ? { ...n, status, resolved_at } : n)))
    setOpenId((id) => (id === note.id ? null : id))

    const { error: err } = await supabase
      .from('app_notes').update({ status, resolved_at }).eq('id', note.id)
    if (err) {
      setNotes((p) => p.map((n) => (n.id === note.id ? { ...n, ...previous } : n)))
      toast.error('Could not update that', { description: 'Nothing was changed.' })
      return
    }
    if (!announce) return
    toast({
      title: status === 'done' ? 'Marked done' : status === 'dismissed' ? 'Set aside' : 'Reopened',
      action: {
        label: 'Undo',
        onClick: () => { void setStatus({ ...note, status, resolved_at }, previous.status, false) },
      },
    })
  }

  /** Removes the note at once, deletes it for real when the Undo window closes. */
  function remove(note: AppNote) {
    // A second tap while the sheet slides away must not queue a second delete
    // that Undo could no longer cancel.
    if (pendingDeletes.current.has(note.id)) return
    const toastId = `improve-delete-${note.id}`
    const restore = () =>
      setNotes((p) => (p.some((n) => n.id === note.id) ? p : [...p, note].sort(byNewest)))

    setNotes((p) => p.filter((n) => n.id !== note.id))
    setOpenId((id) => (id === note.id ? null : id))

    const commit = () => {
      pendingDeletes.current.delete(note.id)
      // Undo is over (a held toast, or a flush on leaving, can outlive it).
      toast.dismiss(toastId)
      supabase.from('app_notes').delete().eq('id', note.id).then(({ error: err }) => {
        if (!err) return
        restore()
        toast.error('Could not delete that', { description: 'The note is back on the list.' })
      })
    }
    const timer = window.setTimeout(commit, UNDO_MS + 400)
    pendingDeletes.current.set(note.id, { timer, commit })

    toast({
      id: toastId,
      title: 'Note deleted',
      duration: UNDO_MS,
      action: {
        label: 'Undo',
        onClick: () => {
          const p = pendingDeletes.current.get(note.id)
          if (!p) return // already committed
          window.clearTimeout(p.timer)
          pendingDeletes.current.delete(note.id)
          restore()
        },
      },
    })
  }

  async function copyAll() {
    try {
      await navigator.clipboard.writeText(formatNotesForHandoff(open))
      haptic('light')
      toast.success(`${open.length} item${open.length === 1 ? '' : 's'} copied`, {
        description: 'Paste the list into the chat for the next update.',
      })
    } catch {
      toast.error('Could not reach the clipboard')
    }
  }

  const prompt = kind === 'bug' ? 'What went wrong?' : 'What would make it better?'

  return (
    <div className="page-shell page-stack">
      <PageHeader title={<>Bugs &amp; ideas</>} subtitle="Catch it now, fix it in the next update" backHref="/profile" />

      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-5">
        {/* Add */}
        <form className="nafs-card p-4 lg:sticky lg:top-6 lg:col-span-2"
          onSubmit={(e) => { e.preventDefault(); add() }}>
          <Segmented label="Kind of note" value={kind} onChange={setKind} options={KIND_OPTIONS} />

          <label htmlFor="note-title" className="sr-only">{prompt}</label>
          <input id="note-title" value={title} onChange={(e) => setTitle(e.target.value)}
            placeholder={prompt}
            enterKeyHint="done" maxLength={200} autoComplete="off"
            className="log-input mt-3" />

          <label htmlFor="note-detail" className="sr-only">Details (optional)</label>
          <textarea id="note-detail" value={detail} onChange={(e) => setDetail(e.target.value)} rows={3}
            placeholder={kind === 'bug'
              ? 'What were you doing when it happened? (optional)'
              : 'Why would it help? (optional)'}
            maxLength={2000}
            className="log-input mt-2 resize-none" />

          <label htmlFor="note-where" className="field-label mt-3">Where did you see it? (optional)</label>
          <input id="note-where" value={where} onChange={(e) => setWhere(e.target.value)}
            placeholder="A screen, or anything that places it"
            maxLength={80} autoComplete="off" enterKeyHint="done"
            className="log-input" />
          <div className="scroll-x -mx-4 mt-2 px-4" role="group" aria-label="Pick a screen">
            {PLACES.map((p) => (
              <button key={p} type="button" aria-pressed={where === p}
                onClick={() => setWhere(where === p ? '' : p)}
                className="chip min-h-[44px] px-4">
                {p}
              </button>
            ))}
          </div>

          {error && <div className="notice notice-error mt-3" role="alert">{error}</div>}

          <button type="submit" disabled={!title.trim() || saving}
            className="btn btn-gold btn-block mt-4">
            {saving ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Plus size={16} aria-hidden />}
            {saving ? 'Saving…' : 'Add to the list'}
          </button>
        </form>

        <div className="flex min-w-0 flex-col gap-4 lg:col-span-3">
          {/* Tabs */}
          <Segmented
            label="List"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'open', label: <span className="tabular-nums">Open · {open.length}</span> },
              { value: 'done', label: <span className="tabular-nums">Closed · {closed.length}</span> },
            ]}
          />

          {/* Kind filter, only when there is something to tell apart */}
          {mixed && (
            <div className="scroll-x" role="group" aria-label="Show">
              {([['all', `All ${inTab.length}`], ['bug', `Bugs ${bugsInTab}`], ['idea', `Ideas ${ideasInTab}`]] as const).map(([k, label]) => (
                <button key={k} type="button" aria-pressed={activeKind === k} onClick={() => setKindFilter(k)}
                  className="chip min-h-[44px] px-4 tabular-nums">
                  {label}
                </button>
              ))}
            </div>
          )}

          {/* List */}
          {shown.length === 0 ? (
            <EmptyState
              icon={tab === 'open' ? <Bug size={24} /> : <CircleCheck size={24} />}
              title={tab === 'open' ? 'Nothing on the list' : 'Nothing closed yet'}
              description={tab === 'open'
                ? 'When something breaks, or an idea arrives while you are using the app, write it here before you forget it.'
                : 'Items you tick off or set aside end up here.'}
            />
          ) : (
            <ul className="nafs-card list-group">
              {shown.map((n) => {
                const isOpen = n.status === 'open'
                return (
                  <li key={n.id}>
                    <SwipeRow
                      start={isOpen
                        ? { label: 'Done', icon: <Check size={18} aria-hidden />, tone: 'green', onAction: () => { void setStatus(n, 'done') } }
                        : { label: 'Reopen', icon: <Undo2 size={18} aria-hidden />, tone: 'gold', onAction: () => { void setStatus(n, 'open') } }}
                      end={{ label: 'Delete', icon: <Trash2 size={18} aria-hidden />, tone: 'red', onAction: () => remove(n) }}
                    >
                      <button type="button" onClick={() => showDetail(n)} className="list-row items-start">
                        <KindTile kind={n.kind} muted={!isOpen} />
                        <span className="min-w-0 flex-1">
                          <span className={cn(
                            'line-clamp-2 break-words text-[15px] font-medium leading-snug',
                            isOpen ? 'text-foreground' : 'text-muted-foreground',
                            n.status === 'done' && 'line-through decoration-white/30',
                          )}>
                            {n.title}
                          </span>
                          {n.detail && (
                            <span className="mt-0.5 line-clamp-1 break-words text-[13px] leading-snug text-muted-foreground">
                              {n.detail}
                            </span>
                          )}
                          <span className="mt-1 block truncate text-xs text-muted-foreground">
                            {KIND_LABEL[n.kind]}
                            {n.where_seen ? ` · ${n.where_seen}` : ''}
                            {` · ${ageLabel(n.created_at)}`}
                            {n.status === 'dismissed' ? ' · set aside' : ''}
                          </span>
                        </span>
                        <ChevronRight size={16} className="mt-2.5 flex-shrink-0 text-muted-foreground/70" aria-hidden />
                      </button>
                    </SwipeRow>
                  </li>
                )
              })}
            </ul>
          )}

          {/* Hand-off */}
          {tab === 'open' && open.length > 0 && (
            <div className="flex flex-col gap-2">
              <button type="button" onClick={copyAll} className="btn btn-secondary btn-block">
                <Copy size={16} aria-hidden /> Copy all {open.length} for the next update
              </button>
              <p className="text-center text-xs leading-relaxed text-muted-foreground">
                Swipe a note right to tick it off, left to delete it. Bugs are listed first when copied.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Note detail */}
      <Sheet
        open={openNote !== null}
        onClose={closeDetail}
        title={sheetNote ? KIND_LABEL[sheetNote.kind] : undefined}
        footer={sheetNote && (
          sheetNote.status === 'open' ? (
            <>
              <button type="button" onClick={() => { void setStatus(sheetNote, 'dismissed') }}
                className="btn btn-secondary min-w-0 flex-1">
                <CircleSlash size={16} aria-hidden /> <span className="truncate">Not doing it</span>
              </button>
              <button type="button" onClick={() => { void setStatus(sheetNote, 'done') }}
                className="btn btn-gold flex-1">
                <Check size={16} aria-hidden /> Done
              </button>
            </>
          ) : (
            <button type="button" onClick={() => { void setStatus(sheetNote, 'open') }}
              className="btn btn-secondary flex-1">
              <Undo2 size={16} aria-hidden /> Reopen
            </button>
          )
        )}
      >
        {sheetNote && (
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <KindTile kind={sheetNote.kind} muted={sheetNote.status !== 'open'} />
              <p className="selectable min-w-0 flex-1 break-words pt-1 text-[17px] font-semibold leading-snug text-foreground">
                {sheetNote.title}
              </p>
            </div>

            {sheetNote.detail && (
              <p className="selectable whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground/85">
                {sheetNote.detail}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {sheetNote.where_seen && (
                <span className="badge max-w-full"><MapPin size={12} aria-hidden /> <span className="truncate">{sheetNote.where_seen}</span></span>
              )}
              <span className="badge">Added {ageLabel(sheetNote.created_at)}</span>
              {sheetNote.status !== 'open' && (
                <span className={cn('badge', sheetNote.status === 'done' && 'badge-green')}>
                  {sheetNote.status === 'done' ? 'Done' : 'Set aside'}
                  {sheetNote.resolved_at ? ` ${ageLabel(sheetNote.resolved_at)}` : ''}
                </span>
              )}
            </div>

            <button type="button" onClick={() => remove(sheetNote)}
              className="btn btn-ghost -mx-2 justify-start px-2 text-red-300">
              <Trash2 size={16} aria-hidden /> Delete this note
            </button>
          </div>
        )}
      </Sheet>
    </div>
  )
}
