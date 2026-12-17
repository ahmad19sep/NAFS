'use client'

import { useMemo, useState } from 'react'
import {
  Bug, Lightbulb, Plus, Check, Trash2, Copy, Loader2,
  Undo2, ClipboardCheck, CircleCheck,
} from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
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

const KIND_STYLE: Record<NoteKind, string> = {
  bug: 'badge-red',
  idea: 'badge-gold',
}

export default function ImproveClient({ userId, initialNotes }: Props) {
  const supabase = createClient()
  const [notes, setNotes] = useState<AppNote[]>(initialNotes)
  const [tab, setTab] = useState<'open' | 'done'>('open')

  const [kind, setKind] = useState<NoteKind>('bug')
  const [title, setTitle] = useState('')
  const [detail, setDetail] = useState('')
  const [where, setWhere] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const open = useMemo(() => notes.filter((n) => n.status === 'open'), [notes])
  const closed = useMemo(() => notes.filter((n) => n.status !== 'open'), [notes])
  const shown = tab === 'open' ? open : closed
  const bugCount = open.filter((n) => n.kind === 'bug').length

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

  async function setStatus(note: AppNote, status: NoteStatus) {
    const before = notes
    const resolved_at = status === 'open' ? null : new Date().toISOString()
    setNotes((p) => p.map((n) => (n.id === note.id ? { ...n, status, resolved_at } : n)))
    const { error: err } = await supabase
      .from('app_notes').update({ status, resolved_at }).eq('id', note.id)
    if (err) { setNotes(before); setError('Could not update that.') }
  }

  async function remove(note: AppNote) {
    const before = notes
    setNotes((p) => p.filter((n) => n.id !== note.id))
    const { error: err } = await supabase.from('app_notes').delete().eq('id', note.id)
    if (err) { setNotes(before); setError('Could not delete that.') }
  }

  async function copyAll() {
    const text = formatNotesForHandoff(open)
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      setError('Could not reach the clipboard. Select the text and copy it by hand.')
    }
  }

  return (
    <div className="page-shell page-stack">
      <PageHeader title={<>Bugs &amp; ideas</>} subtitle="Make the app better" backHref="/profile" />

      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-5">
        {/* Add */}
        <form className="nafs-card p-4 lg:sticky lg:top-6 lg:col-span-2"
          onSubmit={(e) => { e.preventDefault(); add() }}>
          <div className="segmented" role="tablist" aria-label="Kind of note">
            {(['bug', 'idea'] as NoteKind[]).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)}
                className={cn('segmented-item min-h-[40px]', kind === k && 'text-gold')}>
                {k === 'bug' ? <Bug size={15} aria-hidden /> : <Lightbulb size={15} aria-hidden />}
                {k === 'bug' ? 'Something broke' : 'An idea'}
              </button>
            ))}
          </div>

          <input value={title} onChange={(e) => setTitle(e.target.value)}
            aria-label={kind === 'bug' ? 'What went wrong?' : 'What would make it better?'}
            placeholder={kind === 'bug' ? 'What went wrong?' : 'What would make it better?'}
            enterKeyHint="done" maxLength={200}
            className="log-input mt-3" />

          <input value={where} onChange={(e) => setWhere(e.target.value)}
            aria-label="Where did you see it? (optional)"
            placeholder="Where? Home, Health, Coach… (optional)"
            maxLength={80}
            className="log-input mt-2" />

          <textarea value={detail} onChange={(e) => setDetail(e.target.value)} rows={2}
            aria-label="Details (optional)"
            placeholder={kind === 'bug'
              ? 'What were you doing when it happened? (optional)'
              : 'Why would it help? (optional)'}
            maxLength={2000}
            className="log-input mt-2 resize-none" />

          {error && <div className="notice notice-error mt-3" role="alert">{error}</div>}

          <button type="submit" disabled={!title.trim() || saving}
            className="btn btn-gold btn-block mt-3">
            {saving ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Plus size={16} aria-hidden />}
            Add to the list
          </button>
        </form>

        <div className="flex min-w-0 flex-col gap-4 lg:col-span-3">
          {/* Tabs */}
          <div className="segmented" role="tablist" aria-label="List">
            {([['open', `Open (${open.length})`], ['done', `Closed (${closed.length})`]] as const).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className="segmented-item min-h-[40px] tabular-nums">
                {label}
              </button>
            ))}
          </div>

          {/* Hand-off */}
          {tab === 'open' && open.length > 0 && (
            <button type="button" onClick={copyAll} className="btn btn-secondary btn-block">
              {copied ? <><ClipboardCheck size={16} className="text-emerald-400" aria-hidden /> Copied — paste it into the chat</>
                : <><Copy size={16} aria-hidden /> Copy all {open.length} for the next update</>}
            </button>
          )}

          {/* List */}
          {shown.length === 0 ? (
            <EmptyState
              icon={tab === 'open' ? <Bug size={24} /> : <CircleCheck size={24} />}
              title={tab === 'open' ? 'Nothing on the list' : 'Nothing closed yet'}
              description={tab === 'open'
                ? 'When something breaks, or an idea arrives while you are using the app, write it here before you forget it.'
                : 'Items you tick off or dismiss end up here.'}
            />
          ) : (
            <ul className="flex flex-col gap-3">
              {shown.map((n) => (
                <li key={n.id} className="nafs-card overflow-hidden">
                  <div className={cn('flex items-start gap-2.5 p-4 pb-3', n.status !== 'open' && 'opacity-70')}>
                    <span className={cn('badge mt-0.5 flex-shrink-0 uppercase tracking-wider', KIND_STYLE[n.kind])}>
                      {KIND_LABEL[n.kind]}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className={cn('break-words text-[15px] font-semibold leading-snug text-foreground',
                        n.status === 'done' && 'line-through decoration-white/30')}>
                        {n.title}
                      </p>
                      {n.detail && (
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">{n.detail}</p>
                      )}
                      <p className="mt-1.5 text-xs text-muted-foreground">
                        {n.where_seen ? `${n.where_seen} · ` : ''}added {ageLabel(n.created_at)}
                        {n.status === 'dismissed' ? ' · dismissed' : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 border-t border-white/[0.06] px-2 py-1">
                    {n.status === 'open' ? (
                      <>
                        <button type="button" onClick={() => setStatus(n, 'done')}
                          className="btn btn-ghost px-3 text-emerald-300">
                          <Check size={15} aria-hidden /> Done
                        </button>
                        <button type="button" onClick={() => setStatus(n, 'dismissed')}
                          className="btn btn-ghost px-3">
                          Not doing it
                        </button>
                      </>
                    ) : (
                      <button type="button" onClick={() => setStatus(n, 'open')}
                        className="btn btn-ghost px-3">
                        <Undo2 size={15} aria-hidden /> Reopen
                      </button>
                    )}
                    <button type="button" onClick={() => remove(n)} aria-label={`Delete: ${n.title}`}
                      className="icon-btn ml-auto hover:text-red-400 active:text-red-400">
                      <Trash2 size={16} aria-hidden />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {tab === 'open' && open.length > 0 && (
            <p className="text-center text-xs leading-relaxed text-muted-foreground">
              {bugCount > 0
                ? `${bugCount} bug${bugCount === 1 ? '' : 's'} on the list. `
                : ''}
              When the next update comes round, copy the list and paste it into the chat.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
