"use client";

import { useFormatter, useTranslations } from "next-intl";
import { AddressDataTable, type DataTableColumn } from "@/components/data-table";
import { NothingInFilter, NothingYet } from "@/components/empty-state";
import { useAddressWith } from "@/components/pager";
import { Badge } from "@/components/ui/badge";
import type { AuditLogEntry } from "@/features/audit/schemas";
import type { Paginated } from "@/lib/api/pagination";

type Column = "columnDate" | "columnUser" | "columnAction" | "columnEntity" | "columnDetails";

function Header({ column }: { column: Column }) {
    const t = useTranslations("AuditLog");
    return t(column);
}

function When({ value }: { value: Date }) {
    const format = useFormatter();
    return <span className="whitespace-nowrap">{format.dateTime(value, "tableTime")}</span>;
}

function Who({ entry: { user, imported } }: { entry: AuditLogEntry }) {
    const t = useTranslations("AuditLog");
    if (imported) return <span className="text-muted-foreground">{t("sourceLogin")}</span>;
    if (!user) return <span className="text-muted-foreground">{t("system")}</span>;
    if (!user.email) return <span className="text-muted-foreground">{t("removedPerson")}</span>;
    return (
        <div className="flex flex-col">
            <span>{user.name}</span>
            <span className="text-xs text-muted-foreground">{user.email}</span>
        </div>
    );
}

/** What an entry is about: a Person by their name ("Removed person" once gone), anything else by its kind. */
function Entity({ entry: { entity, entityId, entityName } }: { entry: AuditLogEntry }) {
    const t = useTranslations("AuditLog");
    if (!entity) return null;
    return (
        <div className="flex flex-col">
            {entity === "person" && (
                <span className={entityName ? undefined : "text-muted-foreground"}>{entityName ?? t("removedPerson")}</span>
            )}
            <span className="text-xs text-muted-foreground">{entity}</span>
            {entityId && <code className="text-xs break-all text-muted-foreground">{entityId}</code>}
        </div>
    );
}

/** Expandable entry details, readable on touch screens and by keyboard without relying on a hover tooltip. */
function Details({ metadata }: { metadata: AuditLogEntry["metadata"] }) {
    const t = useTranslations("AuditLog");
    if (metadata == null) return null;
    const compact = JSON.stringify(metadata);
    const pretty = JSON.stringify(metadata, null, 2);
    return (
        <details className="max-w-xs text-xs text-muted-foreground">
            <summary className="cursor-pointer truncate font-mono text-foreground hover:underline">
                <span className="sr-only">{t("expandDetails")}: </span>
                <span translate="no">{compact}</span>
            </summary>
            <pre
                translate="no"
                className="mt-1 max-w-sm overflow-x-auto rounded bg-muted p-2 font-mono text-xs whitespace-pre-wrap break-all text-foreground">
                {pretty}
            </pre>
        </details>
    );
}

/** What was done; marked when a Church import brought it, as history of the source Instance. */
function Action({ entry: { action, imported } }: { entry: AuditLogEntry }) {
    const t = useTranslations("AuditLog");
    return (
        <div className="flex flex-wrap items-center gap-2">
            <code translate="no" className="text-xs">
                {action}
            </code>
            {imported && <Badge variant="outline">{t("imported")}</Badge>}
        </div>
    );
}

const columns: DataTableColumn<AuditLogEntry>[] = [
    { accessorKey: "createdAt", header: () => <Header column="columnDate" />, cell: ({ row }) => <When value={row.original.createdAt} /> },
    { id: "user", header: () => <Header column="columnUser" />, enableSorting: false, cell: ({ row }) => <Who entry={row.original} /> },
    {
        accessorKey: "action",
        header: () => <Header column="columnAction" />,
        cell: ({ row }) => <Action entry={row.original} />,
    },
    {
        accessorKey: "entity",
        header: () => <Header column="columnEntity" />,
        cell: ({ row }) => <Entity entry={row.original} />,
    },
    {
        accessorKey: "metadata",
        header: () => <Header column="columnDetails" />,
        enableSorting: false,
        cell: ({ row }) => <Details metadata={row.original.metadata} />,
    },
];

type AuditLogTableProps = {
    data: AuditLogEntry[];
    pagination: Paginated<AuditLogEntry>["pagination"];
    sort: string;
    filtered?: boolean;
};

export function AuditLogTable({ data, pagination, sort, filtered = false }: AuditLogTableProps) {
    const t = useTranslations("AuditLog");
    const addressWith = useAddressWith();
    return (
        <AddressDataTable
            columns={columns}
            data={data}
            pagination={pagination}
            sort={{ value: sort, fields: ["createdAt", "action"] }}
            emptyMessage={
                filtered ? (
                    <NothingInFilter clearHref={addressWith({ action: null, page: null })}>{t("noResults")}</NothingInFilter>
                ) : (
                    <NothingYet>{t("empty")}</NothingYet>
                )
            }
        />
    );
}
