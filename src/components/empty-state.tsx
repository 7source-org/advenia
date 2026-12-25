import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { ActionFailure } from "@/components/action-failure";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { PendingButton } from "@/components/pending-button";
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

/** Nothing with the filters of the address; `clearHref` is the same list without them. Its link moves the focus to the list's title. */
export function NothingInFilter({ clearHref, children, ...props }: EmptyStateProps & { clearHref: string }) {
    return (
        <EmptyState {...props}>
            <p className="font-medium text-foreground">{children}</p>
            <ClearFiltersLink href={clearHref} />
        </EmptyState>
    );
}

/**
 * The list could not be read: the refusal, with its remedy, and "Try again". The button goes away as the list is read
 * again, so `onRetry` first moves the focus to the title of the list; or it stays while `retrying`, and whoever shows this
 * moves the focus when it goes.
 */
export function LoadFailed({
    failure,
    onRetry,
    retrying = false,
    ...props
}: Omit<EmptyStateProps, "children"> & { failure: { error: string; code?: string }; onRetry: () => void; retrying?: boolean }) {
    const t = useTranslations("Common");
    return (
        <EmptyState {...props}>
            <ActionFailure failure={failure} />
            <PendingButton type="button" variant="outline" size="sm" pending={retrying} onClick={onRetry}>
                {t("tryAgain")}
            </PendingButton>
        </EmptyState>
    );
}
