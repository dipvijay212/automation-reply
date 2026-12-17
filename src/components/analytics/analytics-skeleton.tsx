import { CardSkeleton, LoadingRegion } from "@/components/ui/skeleton";

export function AnalyticsSkeleton({ cards = 4, charts = 2 }: { cards?: number; charts?: number }) {
  return (
    <LoadingRegion label="Loading numbers" className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: cards }, (_, i) => (
          <CardSkeleton key={i} />
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        {Array.from({ length: charts }, (_, i) => (
          <CardSkeleton key={i} className="min-h-72" />
        ))}
      </div>
    </LoadingRegion>
  );
}
