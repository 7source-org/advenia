"use client";

import {
    type ColumnDef,
    type RowData,
    createPaginatedRowModel,
    createSortedRowModel,
    rowPaginationFeature,
    rowSortingFeature,
    tableFeatures,
    useTable,
} from "@tanstack/react-table";
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useLostRowFocus } from "@/hooks/use-lost-row-focus";

// TanStack Table v9: every capability (sorting, pagination...) must be registered here
const features = tableFeatures({
    rowSortingFeature,
    sortedRowModel: createSortedRowModel(),
    rowPaginationFeature,
    paginatedRowModel: createPaginatedRowModel(),
});

/** A row is its record, not its place: what a cell holds (an open dialog, the focus) never passes to the next record. */
const rowId = (row: object, index: number) => ("id" in row && typeof row.id === "string" ? row.id : String(index));

/**
 * Column type of DataTable. Define columns outside the component, or in `useMemo` when they depend on props: React
 * takes a new `cell` function for another component, so new columns mount every cell again and its buttons lose the
 * focus. A cell that needs translations or a formatter renders a component that asks for them.
 */
export type DataTableColumn<TData extends RowData> = ColumnDef<typeof features, TData>;

type DataTableProps<TData extends RowData> = {
    /** Stable: see `DataTableColumn` */
    columns: DataTableColumn<TData>[];
    data: TData[];
    emptyMessage?: string;
    /** Client-side mode: rows per page */
    pageSize?: number;
    /**
     * Server-side mode: `data` is only the current page and this is the pagination of the list
     * (the `pagination` field of a `Paginated<T>` from a feature service). Navigation uses the `?page=` URL param.
     */
    serverPagination?: { page: number; pageSize: number; total: number };
    /** With `serverPagination`: asks the owner for another page instead of changing the URL (a list beside others) */
    onPageChange?: (page: number) => void;
    /**
     * Server-side sorting: the current `sort` of the list query (`"name:asc"`) and the column ids the service can
     * sort by (the fields of its `sortQuery`). Clicking a header sets `?sort=` and goes back to page 1. Also without
     * `serverPagination`, for a whole list the service sorts (a Report): the table then never sorts on its own.
     */
    serverSort?: { value: string; fields: readonly string[] };
};

type SortState = "asc" | "desc" | false;

const ariaSort = (state: SortState) => (state === "asc" ? "ascending" : state === "desc" ? "descending" : undefined);

function SortIcon({ state }: { state: SortState }) {
    if (state === "asc") return <ArrowUpIcon />;
    if (state === "desc") return <ArrowDownIcon />;
    return <ArrowUpDownIcon className="opacity-50" />;
}

/**
 * Table with two modes:
 * - client-side sorting and pagination (default; lists up to a few thousand rows);
 * - server-side pagination (`serverPagination`), for lists served page by page by a feature service;
 * - server-side sorting (`serverSort`), with either.
 */
export function DataTable<TData extends RowData>({
    columns,
    data,
    emptyMessage,
    pageSize = 10,
    serverPagination,
    onPageChange,
    serverSort,
}: DataTableProps<TData>) {
    const t = useTranslations("DataTable");
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const serverMode = serverPagination !== undefined;
    const container = useRef<HTMLDivElement>(null);

    const table = useTable(
        {
            features,
            columns,
            data,
            getRowId: rowId,
            manualPagination: serverMode,
            enableSorting: !serverMode && !serverSort,
            initialState: { pagination: { pageIndex: 0, pageSize } },
        },
        (state) => ({ sorting: state.sorting, pagination: state.pagination }),
    );
    const rows = table.getRowModel().rows;
    useLostRowFocus(container, rows);

    const navigate = (changes: Record<string, string>) => {
        const params = new URLSearchParams(searchParams);
        for (const [key, value] of Object.entries(changes)) params.set(key, value);
        router.push(`${pathname}?${params}`);
    };
    const goToPage = (page: number) => (onPageChange ? onPageChange(page) : navigate({ page: String(page) }));

    const [sortField, sortDirection] = serverSort?.value.split(":") ?? [];
    const serverSortState = (columnId: string): SortState => (columnId === sortField ? (sortDirection as "asc" | "desc") : false);
    const sortBy = (columnId: string) =>
        navigate({ sort: `${columnId}:${serverSortState(columnId) === "asc" ? "desc" : "asc"}`, page: "1" });

    const pager = serverMode
        ? {
              current: serverPagination.page,
              total: Math.max(1, Math.ceil(serverPagination.total / serverPagination.pageSize)),
              previous: () => goToPage(serverPagination.page - 1),
              next: () => goToPage(serverPagination.page + 1),
          }
        : {
              current: table.state.pagination.pageIndex + 1,
              total: table.getPageCount(),
              previous: () => table.previousPage(),
              next: () => table.nextPage(),
          };

    return (
        <div ref={container} className="flex flex-col gap-4">
            <div className="overflow-hidden rounded-lg border">
                <Table>
                    <TableHeader>
                        {table.getHeaderGroups().map((headerGroup) => (
                            <TableRow key={headerGroup.id}>
                                {headerGroup.headers.map((header) => {
                                    const { column } = header;
                                    const serverSortable = serverSort?.fields.includes(column.id) ?? false;
                                    const sortable = serverSortable || column.getCanSort();
                                    const state: SortState = serverSortable ? serverSortState(column.id) : column.getIsSorted();
                                    return (
                                        <TableHead key={header.id} aria-sort={sortable ? (ariaSort(state) ?? "none") : undefined}>
                                            {header.isPlaceholder ? null : sortable ? (
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    className="-ml-2"
                                                    onClick={serverSortable ? () => sortBy(column.id) : column.getToggleSortingHandler()}>
                                                    <table.FlexRender header={header} />
                                                    <SortIcon state={state} />
                                                </Button>
                                            ) : (
                                                <table.FlexRender header={header} />
                                            )}
                                        </TableHead>
                                    );
                                })}
                            </TableRow>
                        ))}
                    </TableHeader>
                    <TableBody>
                        {rows.length ? (
                            rows.map((row) => (
                                <TableRow key={row.id} data-row={row.id}>
                                    {row.getAllCells().map((cell) => (
                                        <TableCell key={cell.id}>
                                            <table.FlexRender cell={cell} />
                                        </TableCell>
                                    ))}
                                </TableRow>
                            ))
                        ) : (
                            <TableRow>
                                <TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">
                                    {emptyMessage ?? t("empty")}
                                </TableCell>
                            </TableRow>
                        )}
                    </TableBody>
                </Table>
            </div>

            {pager.total > 1 && (
                <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
                    <span>{t("page", { current: pager.current, total: pager.total })}</span>
                    <Button variant="outline" size="sm" onClick={pager.previous} disabled={pager.current <= 1}>
                        {t("previous")}
                    </Button>
                    <Button variant="outline" size="sm" onClick={pager.next} disabled={pager.current >= pager.total}>
                        {t("next")}
                    </Button>
                </div>
            )}
        </div>
    );
}
