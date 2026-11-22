/** Loading placeholders shaped like the real content: a window header and rows of tab cards. */
export function CardSkeletons({ count = 12 }: { count?: number }) {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading tabs">
      <div className="h-4 w-40 rounded bg-line/10" />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="relative h-[88px] overflow-hidden rounded-card border border-line/5 bg-elev/50 p-3">
            <div className="flex gap-2.5">
              <div className="h-5 w-5 rounded-md bg-line/10" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-4/5 rounded bg-line/10" />
                <div className="h-3 w-2/5 rounded bg-line/[0.07]" />
              </div>
            </div>
            <div className="absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-line/[0.05] to-transparent" />
          </div>
        ))}
      </div>
    </div>
  );
}
