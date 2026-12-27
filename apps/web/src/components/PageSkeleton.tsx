import { Skeleton } from '@/ui/skeleton.tsx';

export function PageSkeleton() {
  return (
    <div role="status" aria-label="Loading" className="px-6 py-5">
      <Skeleton aria-hidden="true" className="h-7 w-48" />
      <Skeleton aria-hidden="true" className="mt-2 h-4 w-72" />
      <div aria-hidden="true" className="mt-8 space-y-3">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-2/3" />
      </div>
    </div>
  );
}
