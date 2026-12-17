// Route skeleton for Dreams: header, dream board, hours logger, stats, chart.
export default function DreamsLoading() {
  return (
    <div className="page-shell page-stack" role="status" aria-busy="true" aria-label="Loading dreams">
      <div className="page-header">
        <div className="space-y-2">
          <div className="skeleton h-7 w-48" />
          <div className="skeleton h-3 w-32 opacity-70" />
        </div>
        <div className="skeleton h-11 w-11 rounded-xl" />
      </div>

      <div className="skeleton h-48 w-full rounded-3xl md:h-56" />

      <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-2 lg:items-start">
        <div className="page-stack">
          <div className="nafs-card space-y-4 p-4">
            <div className="skeleton h-3 w-40" />
            <div className="flex items-center gap-3">
              <div className="skeleton h-12 w-12 flex-shrink-0 rounded-xl" />
              <div className="flex-1 space-y-2">
                <div className="skeleton mx-auto h-8 w-16" />
                <div className="skeleton h-1.5 w-full" />
              </div>
              <div className="skeleton h-12 w-12 flex-shrink-0 rounded-xl" />
            </div>
            <div className="skeleton mx-auto h-3 w-48 opacity-70" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            {[0, 1].map((i) => (
              <div key={i} className="nafs-card space-y-2 p-4">
                <div className="skeleton h-3 w-16 opacity-70" />
                <div className="skeleton h-8 w-20" />
                <div className="skeleton h-3 w-24 opacity-70" />
              </div>
            ))}
          </div>
          <div className="nafs-card flex items-center justify-between p-4">
            <div className="space-y-2">
              <div className="skeleton h-3 w-28 opacity-70" />
              <div className="skeleton h-5 w-32" />
            </div>
            <div className="skeleton h-8 w-24 rounded-full" />
          </div>
        </div>
        <div className="nafs-card space-y-3 p-4">
          <div className="skeleton h-3 w-44" />
          <div className="skeleton h-[140px] w-full opacity-60 md:h-[180px]" />
        </div>
      </div>
      <span className="sr-only">Loading</span>
    </div>
  )
}
