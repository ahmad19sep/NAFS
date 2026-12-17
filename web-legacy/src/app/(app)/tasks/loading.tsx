import { Skeleton } from '@/components/ui/Skeleton'

export default function TasksLoading() {
  return (
    <div className="page-shell page-stack" aria-busy="true" aria-label="Loading tasks">
      <div className="page-header">
        <div className="space-y-2">
          <Skeleton className="h-7 w-24" />
          <Skeleton className="h-3.5 w-40 opacity-70" />
        </div>
        <Skeleton className="h-11 w-24 rounded-xl" />
      </div>
      <Skeleton className="h-[54px] w-full rounded-xl" />
      <div className="flex flex-col gap-4 md:gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-x-6">
        <div className="nafs-card flex items-center gap-4 p-4 lg:col-start-2 lg:row-start-1">
          <Skeleton className="skeleton-circle h-[60px] w-[60px] flex-shrink-0" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3 w-28 opacity-70" />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-4 md:gap-5 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <Skeleton className="h-12 w-full rounded-xl" />
          <div>
            <Skeleton className="mb-3 ml-1 h-3 w-20" />
            <div className="nafs-card list-group">
              {Array.from({ length: 4 }, (_, i) => (
                <div key={i} className="flex min-h-[56px] items-center gap-3 px-4 py-3">
                  <Skeleton className="skeleton-circle h-6 w-6 flex-shrink-0" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <Skeleton className="h-4 w-2/3" />
                    {i % 2 === 0 && <Skeleton className="h-3 w-1/3 opacity-70" />}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
        <Skeleton className="h-28 w-full rounded-2xl lg:col-start-2 lg:row-start-2" />
      </div>
    </div>
  )
}
