"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { NavigationLink } from "@/components/layout/link-pending";
import { Button, buttonVariants } from "@/components/ui/button";
import { hrefWith } from "@/lib/href";
import { cn } from "@/lib/utils";

/** The `pagination` of a `Paginated<T>` from a feature service */
export type Pagination = { page: number; pageSize: number; total: number };

export const pageCount = ({ pageSize, total }: Pagination) => Math.max(1, Math.ceil(total / pageSize));

/** Gives the address of this page with these query parameters changed (null removes one), the rest kept. */
export function useAddressWith() {
    const pathname = usePathname();
    const searchParams = useSearchParams();
    return (changes: Record<string, string | null>) => hrefWith(pathname, searchParams, changes);
}

/** The position between the two ways out of it; nothing when there is only one page. */
function Pager({ current, total, children }: { current: number; total: number; children: [React.ReactNode, React.ReactNode] }) {
    const t = useTranslations("DataTable");
    if (total <= 1) return null;
    return (
        <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
            <span className="tabular-nums">{t("page", { current, total })}</span>
            {children}
        </div>
    );
}

export type AddressPagerProps = {
    pagination: Pagination;
    /** The query parameter that holds the page: a second list on the same page needs its own (`peoplePage`) */
    param?: string;
    /** The id of the list's title: a page opens there, for a list that is not at the top of its page */
    startsAt?: string;
    /** The first page stays in the address too: without the parameter the list is not on the page at all */
    keepsFirst?: boolean;
};

/**
 * The pages of a list whose page lives in the address (`?page=`): links with its filters and order, which open in a new
 * tab too. Never prefetched: rendering a Church page, a prefetch too, records the visit.
 */
export function AddressPager({ pagination, param = "page", startsAt, keepsFirst = false }: AddressPagerProps) {
    const t = useTranslations("DataTable");
    const addressWith = useAddressWith();
    const total = pageCount(pagination);
    const { page } = pagination;

    const linkTo = (target: number, label: string) => {
        const missing = target < 1 || target > total;
        const address = addressWith(missing ? {} : { [param]: target > 1 || keepsFirst ? String(target) : null });
        return (
            <NavigationLink
                href={startsAt ? `${address}#${startsAt}` : address}
                prefetch={false}
                // At the first or last page it stays a link, unavailable: another element would lose the focus of who just used it
                aria-disabled={missing || undefined}
                tabIndex={missing ? -1 : undefined}
                onClick={missing ? (event) => event.preventDefault() : undefined}
                className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "aria-disabled:pointer-events-none aria-disabled:opacity-50",
                )}>
                {label}
            </NavigationLink>
        );
    };
    if (total <= 1) return null;
    return (
        // With other lists on its page, it has the name of its own list
        <nav aria-label={startsAt ? undefined : t("pages")} aria-labelledby={startsAt}>
            <Pager current={page} total={total}>
                {/* Past the end (a list that got shorter), it leads to the last page */}
                {linkTo(Math.min(page - 1, total), t("previous"))}
                {linkTo(page + 1, t("next"))}
            </Pager>
        </nav>
    );
}

type ButtonPagerProps = { current: number; total: number; onPageChange: (page: number) => void };

/** The pages of a list that is not in the address. */
export function ButtonPager({ current, total, onPageChange }: ButtonPagerProps) {
    const t = useTranslations("DataTable");
    return (
        <Pager current={current} total={total}>
            <Button variant="outline" size="sm" onClick={() => onPageChange(current - 1)} disabled={current <= 1}>
                {t("previous")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => onPageChange(current + 1)} disabled={current >= total}>
                {t("next")}
            </Button>
        </Pager>
    );
}
