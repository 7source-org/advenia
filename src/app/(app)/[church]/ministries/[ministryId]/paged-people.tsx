"use client";

import { type ReactNode, useRef } from "react";
import { useListAddress } from "@/components/layout/link-pending";
import { AddressPager, type Pagination } from "@/components/pager";
import { useLostRowFocus } from "@/hooks/use-lost-row-focus";
import { cn } from "@/lib/utils";

type PagedPeopleProps<Row extends { id: string }> = {
    /** The id of the section's title, which names the list and is where another page opens */
    titleId: string;
    rows: Row[];
    pagination: Pagination;
    /** The query parameter with the page */
    pageParam: string;
    emptyMessage: string;
    children: (row: Row) => ReactNode;
};

/**
 * One page of a Ministry's people as a list, dimmed while another one opens. When the row that had the focus goes away, the
 * focus goes to the section's title; it stays mounted when the last one does.
 */
export function PagedPeople<Row extends { id: string }>({
    titleId,
    rows,
    pagination,
    pageParam,
    emptyMessage,
    children,
}: PagedPeopleProps<Row>) {
    const container = useRef<HTMLDivElement>(null);
    const { reloading } = useListAddress();
    useLostRowFocus(container, rows);
    return (
        <div ref={container} aria-busy={reloading || undefined} className="flex flex-col gap-4">
            {rows.length === 0 ? (
                <p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">{emptyMessage}</p>
            ) : (
                <ul
                    aria-labelledby={titleId}
                    className={cn(
                        "divide-y rounded-xl bg-card shadow-card dark:ring-1 dark:ring-border transition-opacity",
                        reloading && "opacity-60",
                    )}>
                    {rows.map((row) => (
                        <li key={row.id} data-row={row.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                            {children(row)}
                        </li>
                    ))}
                </ul>
            )}
            <AddressPager pagination={pagination} param={pageParam} startsAt={titleId} />
        </div>
    );
}
