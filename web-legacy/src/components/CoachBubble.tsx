'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Sparkles, X, Send, Loader2, ExternalLink, LifeBuoy } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock'
import { openQuickAdd } from '@/lib/quick-add'
import ChatPlanButton from '@/components/ChatPlanButton'
import RichText from '@/components/RichText'

/**
 * The coach, reachable from anywhere.
 *
 * A floating button that opens a chat sheet over whatever page you are on,
 * the way a website's support bubble does. It talks to the same /api/ai/chat
 * the Coach page uses — same context, same rules, same sharpened prompt — so
 * an answer here and an answer there cannot disagree.
 *
 * It holds its own short conversation for the session. The full history and
 * the reports live on /coach, which the sheet links to; the bubble hides on
 * that page, where it would only be a second copy.
 *
 * On failure the user's message is never lost: it comes back into the input
 * so it can be sent again.
 */

interface Msg { role: 'user' | 'assistant'; content: string }

export default function CoachBubble() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<Msg[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useBodyScrollLock(open)

  // Keep the newest message in view.
  useEffect(() => {
    if (open) listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [messages, open, busy])

  useEffect(() => {
    if (!open) return
    const t = setTimeout(() => inputRef.current?.focus(), 50)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('keydown', onKey)
    return () => { clearTimeout(t); document.removeEventListener('keydown', onKey) }
  }, [open])

  // Redundant on the Coach page itself.
  if (pathname.startsWith('/coach')) return null

  async function send() {
    const text = input.trim()
    if (!text || busy) return

    const next: Msg[] = [...messages, { role: 'user', content: text }]
    setMessages(next)
    setInput('')
    setError(null)
    setBusy(true)

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The route rebuilds the data context itself and reads the last
        // message as the question; it keeps only the recent turns.
        body: JSON.stringify({ messages: next.slice(-7) }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || typeof data?.reply !== 'string') {
        throw new Error(data?.error || 'The coach could not answer right now.')
      }
      setMessages([...next, { role: 'assistant', content: data.reply }])
    } catch (e: any) {
      // Give the message back rather than dropping it.
      setMessages(messages)
      setInput(text)
      setError(e?.message || 'Not sent — check your connection.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {/* The bubble. Sits above the floating dock, clear of the centre + button. */}
      {!open && (
        <button
          type="button"
          aria-label="Ask the coach"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className="pressable bottom-dock fixed right-4 z-40 flex h-12 w-12 items-center justify-center rounded-full
                     bg-gradient-to-b from-[#1A6B7E] to-[#0F4C5C] text-white
                     ring-2 ring-background
                     shadow-[0_10px_24px_rgba(15,76,92,0.45)] lg:right-6 lg:h-14 lg:w-14"
        >
          <Sparkles size={20} aria-hidden />
        </button>
      )}

      {/* The sheet. The overlay reserves the dock's space, so the input is
          never hidden behind it. */}
      {open && (
        <div className="modal-overlay items-end sm:items-center"
          onClick={(e) => { if (e.target === e.currentTarget) setOpen(false) }}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Coach"
            className="modal-sheet flex h-[min(78dvh,640px)] flex-col"
          >
            <div className="sheet-handle sm:hidden" aria-hidden />

            {/* Header */}
            <div className="sheet-header">
              <div className="flex min-w-0 items-center gap-3">
                <span className="icon-tile icon-tile-gold" aria-hidden>
                  <Sparkles size={18} />
                </span>
                <div className="min-w-0">
                  <h2 className="sheet-title truncate">Coach</h2>
                  <p className="truncate text-xs text-muted-foreground">Answers from your last 30 days</p>
                </div>
              </div>
              <div className="-mr-2.5 flex flex-shrink-0 items-center">
                <Link href="/coach" prefetch onClick={() => setOpen(false)} aria-label="Open full coach"
                  className="icon-btn">
                  <ExternalLink size={18} aria-hidden />
                </Link>
                <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="icon-btn">
                  <X size={20} aria-hidden />
                </button>
              </div>
            </div>

            {/* Messages */}
            <div ref={listRef} role="log" aria-live="polite"
              className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain px-4 pb-3 [-webkit-overflow-scrolling:touch]">
              {messages.length === 0 && !busy && (
                <div className="flex min-h-full flex-col items-center justify-center py-6 text-center">
                  <p className="text-base font-semibold text-foreground">Ask anything</p>
                  <p className="mx-auto mt-1 max-w-[280px] text-[13px] leading-relaxed text-muted-foreground">
                    Why did I miss Fajr this week? What should I fix first? Where am I actually improving?
                  </p>
                  {/* Slipped into something? That is a plan, not a chat — hand it
                      to the planner, which proposes steps you confirm one by one. */}
                  <button
                    type="button"
                    onClick={() => { setOpen(false); openQuickAdd({ mode: 'plan', planMode: 'overcome' }) }}
                    className="pressable mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-full border border-gold/30 bg-gold/10
                               px-4 text-left text-[13px] font-semibold leading-snug text-gold active:bg-gold/20">
                    <LifeBuoy size={15} className="flex-shrink-0" aria-hidden /> I&apos;ve slipped into something — plan a way out
                  </button>
                </div>
              )}
              {messages.map((m, i) => (
                <div key={i} className={cn('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
                  <div className={cn(
                    'max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[15px] leading-relaxed [overflow-wrap:anywhere]',
                    m.role === 'user'
                      ? 'whitespace-pre-wrap rounded-br-md bg-primary text-white'
                      : 'rounded-bl-md border border-white/10 bg-white/[0.06] text-foreground',
                  )}>
                    {m.role === 'assistant' ? <RichText text={m.content} /> : m.content}
                  </div>
                </div>
              ))}
              {busy && (
                <div className="flex justify-start" role="status" aria-label="The coach is replying">
                  <div className="flex items-center gap-1 rounded-2xl rounded-bl-md border border-white/10 bg-white/[0.06] px-4 py-3.5">
                    {[0, 1, 2].map((d) => (
                      <span key={d} className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted-foreground"
                        style={{ animationDelay: `${d * 160}ms` }} />
                    ))}
                  </div>
                </div>
              )}
              {error && <div role="alert" className="notice notice-error">{error}</div>}

              {/* Turn the conversation into tasks and habits, without leaving it.
                  Inside the scroll area so a long plan can never push the input
                  off the sheet. */}
              {messages.length > 0 && (
                <div className="pt-1">
                  <ChatPlanButton messages={messages} compact onNavigate={() => setOpen(false)} />
                </div>
              )}
            </div>

            {/* Input */}
            <div className="flex-shrink-0 border-t border-white/[0.08] px-3 py-2.5">
              <div className="flex items-end gap-1.5 rounded-2xl border border-white/10 bg-white/5 p-1
                              transition-colors focus-within:border-gold/50">
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() }
                  }}
                  rows={1}
                  aria-label="Message the coach"
                  placeholder="Message the coach…"
                  enterKeyHint="send"
                  className="max-h-28 min-h-[44px] flex-1 resize-none bg-transparent px-3 py-2.5 text-base leading-6 text-foreground
                             outline-none placeholder:text-muted-foreground/70 focus-visible:outline-none"
                />
                <button type="button" onClick={send} disabled={!input.trim() || busy} aria-label="Send"
                  className="pressable flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl
                             bg-gold text-[#0b1a2b] disabled:opacity-40">
                  {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Send size={18} aria-hidden />}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
