import { LoadingRegion, Skeleton } from "@/components/ui/skeleton";

export function ProductGridSkeleton() {
  return (
    <LoadingRegion label="Loading products">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="overflow-hidden rounded-xl border bg-surface">
            <Skeleton className="aspect-square rounded-none" />
            <div className="flex flex-col gap-2 p-3">
              <Skeleton className="h-3 w-1/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-5 w-1/2" />
              <Skeleton className="mt-2 h-11 w-full" />
            </div>
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}
