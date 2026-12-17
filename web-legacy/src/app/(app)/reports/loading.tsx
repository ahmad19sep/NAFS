// Route skeleton for /reports. Mirrors the real header, period controls and
// hero so stepping between weeks or months does not shift the layout.
export default function ReportsLoading() {
  return (
    <div className="page-shell page-stack" role="status" aria-busy="true" aria-label="Loading report">
      <div className="page-header">
        <div className="space-y-2">
          <div className="skeleton h-7 w-32" />
          <div className="skeleton h-3 w-48 opacity-70" />
        </div>
      </div>

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="skeleton h-[50px] w-full rounded-xl md:w-64" />
        <div className="flex items-center justify-between gap-2 md:justify-end">
          <div className="skeleton h-11 w-11 rounded-xl" />
          <div className="flex flex-col items-center gap-2 md:min-w-[11rem]">
            <div className="skeleton h-4 w-36" />
            <div className="skeleton h-3 w-20 opacity-70" />
          </div>
          <div className="skeleton h-11 w-11 rounded-xl" />
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-2">
        <div className="nafs-card space-y-4 p-5">
          <div className="skeleton h-3 w-36" />
          <div className="skeleton h-12 w-32" />
          <div className="grid grid-cols-3 gap-2 border-t border-white/10 pt-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex flex-col items-center gap-2">
                <div className="skeleton h-5 w-10" />
                <div className="skeleton h-2.5 w-14 opacity-70" />
              </div>
            ))}
          </div>
        </div>
        <div className="nafs-card space-y-3 p-4 md:p-5">
          <div className="flex items-center gap-3">
            <div className="skeleton h-10 w-10 rounded-xl" />
            <div className="flex-1 space-y-2">
              <div className="skeleton h-4 w-1/2" />
              <div className="skeleton h-3 w-3/4 opacity-70" />
            </div>
          </div>
          <div className="skeleton h-3 w-full opacity-70" />
          <div className="skeleton h-3 w-2/3 opacity-70" />
          <div className="skeleton h-11 w-full rounded-xl" />
        </div>
      </div>

      <div className="page-grid-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="nafs-card space-y-3 p-4">
            <div className="skeleton h-4 w-1/3" />
            <div className="skeleton h-3 w-full opacity-70" />
            <div className="skeleton h-3 w-5/6 opacity-70" />
            <div className="skeleton h-3 w-2/3 opacity-70" />
          </div>
        ))}
      </div>
      <span className="sr-only">Loading</span>
    </div>
  )
}
