import type { ReactNode } from 'react'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { cn } from '@/lib/utils'

interface PageHeaderProps {
  title: ReactNode
  subtitle?: ReactNode
  /** Renders a 44px back button linking here (prefetched). */
  backHref?: string
  backLabel?: string
  /** Right-aligned actions (icon-btn / btn). */
  actions?: ReactNode
  className?: string
}

/** Standard page header: optional back button, title + subtitle, actions. */
export default function PageHeader({
  title, subtitle, backHref, backLabel = 'Back', actions, className,
}: PageHeaderProps) {
  return (
    <header className={cn('page-header', className)}>
      <div className="flex min-w-0 items-center gap-1">
        {backHref && (
          <Link href={backHref} prefetch aria-label={backLabel} className="icon-btn -ml-2.5">
            <ChevronLeft size={22} aria-hidden />
          </Link>
        )}
        <div className="min-w-0">
          <h1 className="page-title truncate">{title}</h1>
          {subtitle && <p className="page-subtitle truncate">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-shrink-0 items-center gap-1">{actions}</div>}
    </header>
  )
}
