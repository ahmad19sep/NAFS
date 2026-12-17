'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Sparkles, ArrowUpRight, LifeBuoy, X } from 'lucide-react'
import Sheet from '@/components/ui/Sheet'
import { haptic } from '@/components/ui/haptic'
import { openQuickAdd } from '@/lib/quick-add'
import ChatPlanButton from '@/components/ChatPlanButton'
import { ChatBubble, ChatComposer, TypingIndicator, type ChatMsg } from '@/app/(app)/coach/chat-ui'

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

const QUICK_PROMPTS = [
  'What should I fix first?',
  'Where am I actually improving?',
  'What did I miss this week?',
]

export default function CoachBubble() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMsg[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  // Messages present when the sheet was opened do not animate in again.
  const shownCount = useRef(0)

  const close = useCallback(() => setOpen(false), [])

  // Keep the newest message in view (the sheet body is the scroller).
  useEffect(() => {
    if (!open) return
    const raf = requestAnimationFrame(() => {
      const scroller = endRef.current?.closest('.sheet-body')
      if (scroller) scroller.scrollTop = scroller.scrollHeight
    })
    return () => cancelAnimationFrame(raf)
  }, [messages, open, busy, error])

  // With a real keyboard, start typing straight away. On touch the field is
  // left alone so the keyboard does not cover the sheet as it opens.
  useEffect(() => {
    if (!open) return
    shownCount.current = messages.length
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return
    const t = window.setTimeout(() => inputRef.current?.focus(), 80)
    return () => window.clearTimeout(t)
    // Only when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Redundant on the Coach page itself.
  if (pathname.startsWith('/coach')) return null

  // These screens pin an action bar just above the dock; sit above it rather
  // than on top of its Save / Next button.
  const raised = pathname === '/log' || pathname === '/health'

  async function send(preset?: string) {
    const text = (preset ?? input).trim()
    if (!text || busy) return

    const previous = messages
    const next: ChatMsg[] = [...previous, { role: 'user', content: text }]
    setMessages(next)
    // A tapped suggestion must not throw away a draft that is being typed.
    if (!preset) setInput('')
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
      haptic('light')
    } catch (e: unknown) {
      // Give the message back rather than dropping it.
      setMessages(previous)
      setInput((current) => current || text)
      setError(
        e instanceof TypeError || !(e instanceof Error) || !e.message
          ? 'Not sent — check your connection.'
          : e.message,
      )
      haptic('error')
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
          style={raised ? { bottom: 'calc(var(--safe-bottom) + var(--dock-space) + 5.5rem)' } : undefined}
          className="pressable bottom-dock fixed right-4 z-30 flex h-12 w-12 items-center justify-center rounded-full
                     bg-gradient-to-b from-[#1A6B7E] to-[#0F4C5C] text-white
                     ring-2 ring-background
                     shadow-[0_10px_24px_rgba(15,76,92,0.45)] lg:right-6 lg:h-14 lg:w-14"
        >
          <Sparkles size={20} aria-hidden />
        </button>
      )}

      <Sheet
        open={open}
        onClose={close}
        className="h-[min(78dvh,640px)]"
        title={
          <span className="flex min-w-0 items-center gap-3">
            <span className="icon-tile icon-tile-gold" aria-hidden>
              <Sparkles size={18} />
            </span>
            <span className="min-w-0">
              <span className="block truncate">Coach</span>
              <span className="block truncate text-xs font-normal tracking-normal text-muted-foreground">
                Answers from your last 30 days
              </span>
            </span>
          </span>
        }
        footer={
          <ChatComposer
            value={input}
            onChange={setInput}
            onSend={() => send()}
            busy={busy}
            inputRef={inputRef}
            className="flex-1"
          />
        }
      >
        <div role="log" aria-live="polite" aria-label="Conversation with the coach"
          className="flex min-h-full flex-col gap-2.5">
          {messages.length === 0 && !busy ? (
            <div className="flex flex-1 flex-col items-center justify-center py-4 text-center">
              <p className="text-base font-semibold text-foreground">Ask anything</p>
              <p className="mx-auto mt-1 max-w-[280px] text-[13px] leading-relaxed text-muted-foreground">
                The coach reads your habits, tasks, sleep and goals before it answers.
              </p>
              <div className="mt-4 flex w-full flex-col gap-2">
                {QUICK_PROMPTS.map((q) => (
                  <button key={q} type="button" onClick={() => send(q)}
                    className="pressable flex min-h-[48px] w-full items-center rounded-2xl border border-white/10 bg-white/[0.05] px-4 text-left text-[15px] leading-snug text-foreground active:bg-white/10">
                    {q}
                  </button>
                ))}
              </div>
              {/* Slipped into something? That is a plan, not a chat — hand it
                  to the planner, which proposes steps you confirm one by one. */}
              <button
                type="button"
                onClick={() => { close(); openQuickAdd({ mode: 'plan', planMode: 'overcome' }) }}
                className="pressable mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-full border border-gold/30 bg-gold/10
                           px-4 text-left text-[13px] font-semibold leading-snug text-gold active:bg-gold/20">
                <LifeBuoy size={15} className="flex-shrink-0" aria-hidden /> I&apos;ve slipped into something — plan a way out
              </button>
              <Link href="/coach?tab=chat" prefetch onClick={close}
                className="pressable-dim mt-1 inline-flex min-h-[44px] items-center gap-1 px-3 text-[13px] font-medium text-muted-foreground">
                Open the full coach <ArrowUpRight size={14} aria-hidden />
              </Link>
            </div>
          ) : (
            <div className="-mt-1 flex justify-end">
              <Link href="/coach?tab=chat" prefetch onClick={close}
                className="pressable-dim -mr-2 inline-flex min-h-[44px] items-center gap-1 px-2 text-xs font-medium text-muted-foreground">
                Open the full coach <ArrowUpRight size={14} aria-hidden />
              </Link>
            </div>
          )}

          {messages.map((m, i) => (
            <ChatBubble key={i} message={m} animate={i >= shownCount.current} />
          ))}
          {busy && <TypingIndicator />}

          {error && (
            <div role="alert" className="notice notice-error items-center py-1.5 pr-1">
              <span className="min-w-0 flex-1">{error}</span>
              <button type="button" onClick={() => setError(null)} aria-label="Dismiss" className="icon-btn -my-1 text-red-200">
                <X size={16} aria-hidden />
              </button>
            </div>
          )}

          {/* Turn the conversation into tasks and habits, without leaving it.
              Inside the scroll area so a long plan can never push the input
              off the sheet. */}
          {messages.length > 0 && (
            <div className="pt-1">
              <ChatPlanButton messages={messages} compact onNavigate={close} />
            </div>
          )}
          <div ref={endRef} aria-hidden />
        </div>
      </Sheet>
    </>
  )
}
