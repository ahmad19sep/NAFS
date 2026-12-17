import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface EmptyStateProps {
  /** e.g. <Inbox size={24} /> */
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  /** e.g. <button className="btn btn-gold">Add one</button> */
  action?: ReactNode
  /** Wrap in a nafs-card (default) or render bare inside an existing card. */
  bare?: boolean
  className?: string
}

export default function EmptyState({ icon, title, description, action, bare, className }: EmptyStateProps) {
  return (
    <div className={cn('empty-state', !bare && 'nafs-card', className)}>
      {icon && <div className="empty-state-icon" aria-hidden>{icon}</div>}
      <p className="empty-state-title">{title}</p>
      {description && <p className="empty-state-text">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}
