"use client";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";

type ChatSkeletonProps = {
    name: string;
    churchName: string;
    /** Window controls of the popup, which already work */
    controls?: ReactNode;
    heading?: "h1" | "h2";
};

/** The assistant's workspace while its code arrives, in the same places: header, tabs, messages and composer. */
export function ChatSkeleton({ name, churchName, controls, heading: Heading = "h2" }: ChatSkeletonProps) {
    const t = useTranslations("Common");
    return (
        <div aria-busy="true" className="flex min-h-0 flex-1 flex-col">
            <header className="flex items-center justify-between gap-2 border-b bg-card px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                    <Skeleton className="size-8 shrink-0 rounded-full" />
                    <div className="min-w-0">
                        <Heading className="truncate text-sm font-semibold text-foreground">{name}</Heading>
                        <p className="truncate text-xs text-muted-foreground">{churchName}</p>
                    </div>
                </div>
                <div className="flex items-center gap-1">{controls}</div>
            </header>
            <p role="status" className="sr-only">
                {t("loading")}
            </p>
            <div className="border-b bg-card px-3 py-2">
                <Skeleton className="h-8 w-full" />
            </div>
            <div className="flex flex-1 flex-col gap-3 p-3.5">
                <Skeleton className="h-10 w-3/5 self-end" />
                <Skeleton className="h-16 w-4/5" />
            </div>
            <div className="border-t bg-card p-3">
                <Skeleton className="h-10 w-full" />
            </div>
        </div>
    );
}
