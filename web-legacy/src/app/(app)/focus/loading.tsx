import { Skeleton } from '@/components/ui/Skeleton'

export default function FocusLoading() {
  return (
    <div className="page-shell page-stack" aria-busy="true" aria-label="Loading focus timer">
      <div className="page-header">
        <div className="space-y-2">
          <Skeleton className="h-7 w-24" />
          <Skeleton className="h-3.5 w-44 opacity-70" />
        </div>
        <Skeleton className="h-11 w-11 rounded-xl" />
      </div>
      <div className="flex flex-col gap-4 md:gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-x-6">
        <div className="nafs-card flex flex-col items-center gap-6 px-4 py-6">
          <Skeleton className="h-11 w-full max-w-sm rounded-xl" />
          <Skeleton className="skeleton-circle h-[min(68vw,17.5rem)] w-[min(68vw,17.5rem)]" />
          <Skeleton className="h-14 w-full max-w-xs rounded-2xl" />
        </div>
        <div className="flex flex-col gap-4 md:gap-5">
          <div className="grid grid-cols-3 gap-2">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-[62px] rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-40 w-full rounded-2xl" />
        </div>
      </div>
    </div>
  )
}
