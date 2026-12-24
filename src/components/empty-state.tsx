import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { ActionFailure } from "@/components/action-failure";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Where a list would be, why there is none and what to do about it. The three never stand in for each other: a list that
// could not be read does not say that there is nothing.

type EmptyStateProps = { id?: string; className?: string; children: ReactNode };

function EmptyState({ className, ...props }: EmptyStateProps) {
    return (
        <div
            data-slot="empty-state"
            className={cn("flex flex-col items-center gap-3 px-4 py-8 text-center text-sm text-pretty text-muted-foreground", className)}
            {...props}
        />
    );
}

/** The list was read and has nothing yet; `hint` says how to start. */
export function NothingYet({ hint, children, ...props }: EmptyStateProps & { hint?: ReactNode }) {
    return (
        <EmptyState {...props}>
            <div className="space-y-1">
                <p className="font-medium text-foreground">{children}</p>
                {hint && <p>{hint}</p>}
            </div>
        </EmptyState>
    );
}

/** Nothing with the filters of the address; `clearHref` is the same list without them. */
export function NothingInFilter({ clearHref, children, ...props }: EmptyStateProps & { clearHref: string }) {
    const t = useTranslations("Common");
    return (
        <EmptyState {...props}>
            <p className="font-medium text-foreground">{children}</p>
            <Link href={clearHref} replace prefetch={false} className={buttonVariants({ variant: "outline", size: "sm" })}>
                {t("clearFilters")}
            </Link>
        </EmptyState>
    );
}

/**
 * The list could not be read: the refusal, with its remedy, and "Try again". The button goes away as the list is read
 * again, so `onRetry` first moves the focus to the title of the list.
 */
export function LoadFailed({
    failure,
    onRetry,
    ...props
}: Omit<EmptyStateProps, "children"> & { failure: { error: string; code?: string }; onRetry: () => void }) {
    const t = useTranslations("Common");
    return (
        <EmptyState {...props}>
            <ActionFailure failure={failure} />
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                {t("tryAgain")}
            </Button>
        </EmptyState>
    );
}
