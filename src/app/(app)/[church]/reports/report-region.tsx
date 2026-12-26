"use client";

import { useListAddress } from "@/components/layout/link-pending";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** Marks the Report output as busy and dims it while new filters or sort order are on their way. */
export function ReportRegion({ label, children }: { label: string; children: React.ReactNode }) {
    const { reloading } = useListAddress();
    return (
        <section
            aria-label={label}
            aria-busy={reloading || undefined}
            className={cn("flex flex-col gap-6 transition-opacity", reloading && "opacity-60")}>
            {children}
        </section>
    );
}

/** Placeholder shown while a Report streams in beneath its filters. */
export function ReportSkeleton() {
    return (
        <div aria-busy="true" className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Skeleton className="h-16 rounded-xl" />
                <Skeleton className="h-16 rounded-xl" />
                <Skeleton className="h-16 rounded-xl" />
                <Skeleton className="h-16 rounded-xl" />
            </div>
            <Skeleton className="h-64 rounded-xl" />
        </div>
    );
}
