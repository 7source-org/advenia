"use client";

import { useFormatter, useTranslations } from "next-intl";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import type { AuditLogEntry } from "@/features/audit/schemas";
import type { Paginated } from "@/lib/api/pagination";

type Column = "columnDate" | "columnUser" | "columnAction" | "columnEntity" | "columnDetails";

function Header({ column }: { column: Column }) {
    const t = useTranslations("AuditLog");
    return t(column);
}

function When({ value }: { value: Date }) {
    const format = useFormatter();
    return <span className="whitespace-nowrap">{format.dateTime(value, { dateStyle: "short", timeStyle: "medium" })}</span>;
}

function Who({ user }: { user: AuditLogEntry["user"] }) {
    const t = useTranslations("AuditLog");
    if (!user) return <span className="text-muted-foreground">{t("system")}</span>;
    if (!user.email) return <span className="text-muted-foreground">{t("deletedUser")}</span>;
    return (
        <div className="flex flex-col">
            <span>{user.name}</span>
            <span className="text-xs text-muted-foreground">{user.email}</span>
        </div>
    );
}

const columns: DataTableColumn<AuditLogEntry>[] = [
    { accessorKey: "createdAt", header: () => <Header column="columnDate" />, cell: ({ row }) => <When value={row.original.createdAt} /> },
    { id: "user", header: () => <Header column="columnUser" />, enableSorting: false, cell: ({ row }) => <Who user={row.original.user} /> },
    {
        accessorKey: "action",
        header: () => <Header column="columnAction" />,
        cell: ({ row }) => <code className="text-xs">{row.original.action}</code>,
    },
    {
        accessorKey: "entity",
        header: () => <Header column="columnEntity" />,
        cell: ({ row }) =>
            row.original.entity && (
                <span className="text-xs" title={row.original.entityId ?? undefined}>
                    {row.original.entity}
                </span>
            ),
    },
    {
        accessorKey: "metadata",
        header: () => <Header column="columnDetails" />,
        enableSorting: false,
        cell: ({ row }) =>
            row.original.metadata != null && (
                <code
                    className="block max-w-xs truncate text-xs text-muted-foreground"
                    title={JSON.stringify(row.original.metadata, null, 2)}>
                    {JSON.stringify(row.original.metadata)}
                </code>
            ),
    },
];

type AuditLogTableProps = { data: AuditLogEntry[]; pagination: Paginated<AuditLogEntry>["pagination"]; sort: string };

export function AuditLogTable({ data, pagination, sort }: AuditLogTableProps) {
    const t = useTranslations("AuditLog");
    return (
        <DataTable
            columns={columns}
            data={data}
            serverPagination={pagination}
            serverSort={{ value: sort, fields: ["createdAt", "action"] }}
            emptyMessage={t("empty")}
        />
    );
}
