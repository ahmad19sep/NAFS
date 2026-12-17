import { Fragment, memo, type ReactNode } from 'react'

/**
 * Minimal markdown for AI replies: paragraphs, headings, bullet and numbered
 * lists, **bold**, *italic* and `code`. Deliberately small — model output is
 * rendered as text nodes, never as HTML.
 */
// Italic needs a non-space on both inner edges, so "2 * 3" and stray
// asterisks stay literal.
const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\s](?:[^*\n]*[^*\s])?\*)/g

function renderInline(s: string): ReactNode[] {
  return s.split(INLINE).map((part, i) => {
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i} className="font-semibold text-gold">{part.slice(2, -2)}</strong>
    }
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={i} className="rounded-md bg-white/10 px-1 py-0.5 text-[0.92em] tabular-nums">
          {part.slice(1, -1)}
        </code>
      )
    }
    if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) {
      return <em key={i}>{part.slice(1, -1)}</em>
    }
    return <Fragment key={i}>{part}</Fragment>
  })
}

function RichText({ text }: { text: string }) {
  const lines = text.split('\n')
  return (
    <div className="space-y-1.5 [overflow-wrap:anywhere]">
      {lines.map((line, i) => {
        const t = line.trim()
        if (!t) return null

        if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) {
          return <div key={i} className="divider my-2" role="separator" />
        }

        const heading = /^#{1,6}\s+(.*)$/.exec(t)
        if (heading) {
          return (
            <p key={i} className="pt-1.5 font-semibold text-foreground first:pt-0">
              {renderInline(heading[1].replace(/\s*#+$/, ''))}
            </p>
          )
        }

        const numbered = /^(\d{1,2})[.)]\s+(.*)$/.exec(t)
        if (numbered) {
          return (
            <div key={i} className="flex gap-2">
              <span className="min-w-[1.25rem] flex-shrink-0 font-semibold tabular-nums text-gold">{numbered[1]}.</span>
              <span className="min-w-0 flex-1">{renderInline(numbered[2])}</span>
            </div>
          )
        }

        if (/^[-•*]\s+/.test(t)) {
          return (
            <div key={i} className="flex gap-2">
              <span className="flex-shrink-0 text-gold" aria-hidden>•</span>
              <span className="min-w-0 flex-1">{renderInline(t.replace(/^[-•*]\s+/, ''))}</span>
            </div>
          )
        }

        // A blank line before a paragraph reads as a paragraph break.
        const afterGap = i > 0 && !lines[i - 1].trim()
        return <p key={i} className={afterGap ? 'pt-1' : undefined}>{renderInline(t)}</p>
      })}
    </div>
  )
}

// Chat lists re-render on every keystroke; a reply's text never changes.
export default memo(RichText)
