import { memo } from 'react'

/**
 * Minimal markdown for AI replies: **bold**, bullet lines, paragraphs.
 * Deliberately small — model output is rendered as text, never as HTML.
 */
function renderInline(s: string) {
  return s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**')
      ? <strong key={i} className="font-semibold text-gold">{part.slice(2, -2)}</strong>
      : <span key={i}>{part}</span>
  )
}

function RichText({ text }: { text: string }) {
  return (
    <div className="space-y-1.5 [overflow-wrap:anywhere]">
      {text.split('\n').map((line, i) => {
        const t = line.trim()
        if (!t) return null
        if (/^[-•*]\s+/.test(t)) {
          return (
            <div key={i} className="flex gap-2">
              <span className="flex-shrink-0 text-gold" aria-hidden>•</span>
              <span className="min-w-0 flex-1">{renderInline(t.replace(/^[-•*]\s+/, ''))}</span>
            </div>
          )
        }
        return <p key={i}>{renderInline(t)}</p>
      })}
    </div>
  )
}

// Chat lists re-render on every keystroke; a reply's text never changes.
export default memo(RichText)
