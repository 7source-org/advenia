"use client";

import {
    type ColumnDef,
    type Header,
    type RowData,
    createPaginatedRowModel,
    createSortedRowModel,
    rowPaginationFeature,
    rowSortingFeature,
    tableFeatures,
    useTable,
} from "@tanstack/react-table";
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { useListAddress } from "@/components/layout/link-pending";
import { AddressPager, type AddressPagerProps, ButtonPager, type Pagination, pageCount, useAddressWith } from "@/components/pager";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useLostRowFocus } from "@/hooks/use-lost-row-focus";
import { cn } from "@/lib/utils";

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
 * Column type of the three tables. Define columns outside the component, or in `useMemo` when they depend on props: React
 * takes a new `cell` function for another component, so new columns mount every cell again and its buttons lose the
 * focus. A cell that needs translations or a formatter renders a component that asks for them.
 */
export type DataTableColumn<TData extends RowData> = ColumnDef<typeof features, TData>;

/** The text of a cell that may be a sentence, or a name someone wrote: it wraps, where a cell otherwise keeps one line. */
export function ProseCell({ className, ...props }: React.ComponentProps<"div">) {
    return <div className={cn("min-w-48 wrap-anywhere whitespace-normal", className)} {...props} />;
}

/** The current `sort` of the list query (`"name:asc"`) and the column ids the service can sort by (its `sortQuery` fields) */
type ServerSort = { value: string; fields: readonly string[] };

type TableProps<TData extends RowData> = {
    /** Stable: see `DataTableColumn` */
    columns: DataTableColumn<TData>[];
    data: TData[];
    emptyMessage?: React.ReactNode;
};

type SortState = "asc" | "desc" | false;

const ariaSort = (state: SortState) => (state === "asc" ? "ascending" : state === "desc" ? "descending" : undefined);

function SortIcon({ state }: { state: SortState }) {
    if (state === "asc") return <ArrowUpIcon />;
    if (state === "desc") return <ArrowDownIcon />;
    return <ArrowUpDownIcon className="opacity-50" />;
}

/** Rows as the server sent them: one page, or a whole list, in its order. */
function useServerRows<TData extends RowData>(columns: DataTableColumn<TData>[], data: TData[]) {
    return useTable({ features, columns, data, getRowId: rowId, manualPagination: true, enableSorting: false }, () => null);
}

type TableViewProps<TData extends RowData> = {
    table: Pick<ReturnType<typeof useServerRows<TData>>, "getHeaderGroups" | "getRowModel" | "FlexRender">;
    emptyMessage?: React.ReactNode;
    /** Other rows are on their way */
    busy?: boolean;
    /** How a column is ordered, and what its header does; undefined = its header is only text */
    sortOf: (column: Header<typeof features, TData>["column"]) => { state: SortState; toggle: () => void } | undefined;
    /** The pager */
    children?: React.ReactNode;
};

/** What the three tables share: the header, the rows, the message in their place and the busy state. */
function TableView<TData extends RowData>({ table, emptyMessage, busy, sortOf, children }: TableViewProps<TData>) {
    const t = useTranslations("DataTable");
    const container = useRef<HTMLDivElement>(null);
    const groups = table.getHeaderGroups();
    const { rows } = table.getRowModel();
    useLostRowFocus(container, rows);

    return (
        <div ref={container} aria-busy={busy || undefined} className="flex flex-col gap-4">
            <div
                className={cn(
                    "overflow-hidden rounded-xl bg-card shadow-card transition-opacity dark:ring-1 dark:ring-border",
                    busy && "opacity-60",
                )}>
                <Table>
                    <TableHeader>
                        {groups.map((group) => (
                            <TableRow key={group.id}>
                                {group.headers.map((header) => {
                                    const sort = sortOf(header.column);
                                    return (
                                        <TableHead key={header.id} aria-sort={sort && (ariaSort(sort.state) ?? "none")}>
                                            {header.isPlaceholder ? null : sort ? (
                                                <Button variant="ghost" size="sm" className="-ml-3.5 text-sm" onClick={sort.toggle}>
                                                    <table.FlexRender header={header} />
                                                    <SortIcon state={sort.state} />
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
                                <TableCell
                                    colSpan={groups[0]?.headers.length}
                                    className="h-24 whitespace-normal text-center text-muted-foreground">
                                    {emptyMessage ?? t("empty")}
                                </TableCell>
                            </TableRow>
                        )}
                    </TableBody>
                </Table>
            </div>
            {children}
        </div>
    );
}

type AddressDataTableProps<TData extends RowData> = TableProps<TData> &
    /** Of its pager, for a list beside others on its page */
    Pick<AddressPagerProps, "param" | "startsAt" | "keepsFirst"> &
    (
        | {
              /** `data` is only this page: the `pagination` of a `Paginated<T>` from a feature service (`?page=`) */
              pagination: Pagination;
              /** A click in a header sets `?sort=` and goes back to page 1 */
              sort?: ServerSort;
          }
        // A whole list that the service orders (a Report)
        | { pagination?: undefined; sort: ServerSort }
    );

/** A list whose page and order live in the address: a feature service pages and orders it, and its pages are links. */
export function AddressDataTable<TData extends RowData>({
    columns,
    data,
    emptyMessage,
    pagination,
    sort,
    ...pager
}: AddressDataTableProps<TData>) {
    const table = useServerRows(columns, data);
    const { reloading, replace } = useListAddress();
    const hrefWith = useAddressWith();
    const [field, direction] = sort?.value.split(":") ?? [];

    return (
        <TableView
            table={table}
            emptyMessage={emptyMessage}
            busy={reloading}
            sortOf={({ id }) => {
                if (!sort?.fields.includes(id)) return undefined;
                const state: SortState = id === field && (direction === "desc" ? "desc" : "asc");
                return { state, toggle: () => replace(hrefWith({ sort: `${id}:${state === "asc" ? "desc" : "asc"}`, page: null })) };
            }}>
            {pagination && <AddressPager pagination={pagination} {...pager} />}
        </TableView>
    );
}

type CallbackDataTableProps<TData extends RowData> = TableProps<TData> & {
    /** `data` is only this page */
    pagination: Pagination;
    /** Reads another page; the table is busy until it settles */
    onPageChange: (page: number) => Promise<void>;
};

/** A list beside others on its page, whose owner keeps the page and reads the next one. */
export function CallbackDataTable<TData extends RowData>({
    columns,
    data,
    emptyMessage,
    pagination,
    onPageChange,
}: CallbackDataTableProps<TData>) {
    const table = useServerRows(columns, data);
    const [reading, setReading] = useState(false);

    async function open(page: number) {
        if (reading) return;
        setReading(true);
        try {
            await onPageChange(page);
        } finally {
            setReading(false);
        }
    }

    return (
        <TableView table={table} emptyMessage={emptyMessage} busy={reading} sortOf={() => undefined}>
            <ButtonPager current={pagination.page} total={pageCount(pagination)} onPageChange={(page) => void open(page)} />
        </TableView>
    );
}

type ClientDataTableProps<TData extends RowData> = TableProps<TData> & {
    /** Rows per page */
    pageSize?: number;
};

/** A list that is here whole (up to a few thousand rows): the browser orders it and turns its pages. */
export function ClientDataTable<TData extends RowData>({ columns, data, emptyMessage, pageSize = 10 }: ClientDataTableProps<TData>) {
    const table = useTable(
        { features, columns, data, getRowId: rowId, initialState: { pagination: { pageIndex: 0, pageSize } } },
        (state) => ({ sorting: state.sorting, pagination: state.pagination }),
    );

    return (
        <TableView
            table={table}
            emptyMessage={emptyMessage}
            sortOf={(column) => (column.getCanSort() ? { state: column.getIsSorted(), toggle: () => column.toggleSorting() } : undefined)}>
            <ButtonPager
                current={table.state.pagination.pageIndex + 1}
                total={table.getPageCount()}
                onPageChange={(page) => table.setPageIndex(page - 1)}
            />
        </TableView>
    );
}
