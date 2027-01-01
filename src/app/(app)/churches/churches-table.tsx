"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { createContext, use, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { AddressDataTable, type DataTableColumn } from "@/components/data-table";
import { NothingInFilter, NothingYet } from "@/components/empty-state";
import { useAddressWith } from "@/components/pager";
import { TypedConfirmDialog } from "@/components/typed-confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { useServerAction } from "@/hooks/use-server-action";
import type { Paginated } from "@/lib/api/pagination";
import { deleteChurchAction, setChurchActiveAction } from "./actions";
import { type ChurchActionRow, ChurchActions } from "./church-actions";
import type { ChurchRow } from "./church-row";

type ChurchesTableProps = {
    data: ChurchRow[];
    pagination: Paginated<ChurchRow>["pagination"];
    /** Current `sort` of the list query */
    sort: string;
    filtered?: boolean;
};

type ChurchDialogHandlers = {
    onDeactivate: (church: ChurchActionRow) => void;
    onDelete: (church: ChurchActionRow) => void;
};

const ChurchDialogContext = createContext<ChurchDialogHandlers | null>(null);

function ActionsCell({ church }: { church: ChurchRow }) {
    const handlers = use(ChurchDialogContext);
    if (!handlers) return null;
    return <ChurchActions church={church} onDeactivate={handlers.onDeactivate} onDelete={handlers.onDelete} />;
}

const pathOf = (slug: string) => `/${slug}`;

type Column = "name" | "activePersons" | "administrators" | "status" | "country" | "slug" | "createdAt" | "actions";

function Header({ column }: { column: Column }) {
    const t = useTranslations("Churches");
    return t(column);
}

function DateTime({ value }: { value: Date }) {
    const format = useFormatter();
    return format.dateTime(value, "table");
}

function StatusBadge({ church: { active, importedAt } }: { church: ChurchRow }) {
    const t = useTranslations("Churches");
    return (
        <Badge variant={active ? "outline" : "destructive"}>
            {active ? t("active") : importedAt ? t("importedInactive") : t("inactive")}
        </Badge>
    );
}

function ActivePersonCount({ count }: { count: number }) {
    const format = useFormatter();
    return <span className="tabular-nums">{format.number(count)}</span>;
}

/** A Church with no administrator needs the Instance administrator to name one: it stands out */
function AdministratorCount({ count }: { count: number }) {
    const t = useTranslations("Churches");
    const format = useFormatter();
    return count > 0 ? (
        <span className="tabular-nums">{format.number(count)}</span>
    ) : (
        <Badge variant="destructive">{t("noAdministrator")}</Badge>
    );
}

function WhatsAppHeader() {
    const t = useTranslations("WhatsApp");
    return t("tab");
}

function WhatsAppStatus({ summary }: { summary: ChurchRow["whatsApp"] }) {
    const t = useTranslations("WhatsApp");
    if (!summary) return null;
    return (
        <div className="flex flex-col items-start gap-1">
            <Badge variant={summary.status === "connected" ? "default" : "outline"}>{t(summary.status)}</Badge>
            {summary.provider !== "off" && <span className="text-muted-foreground">{t(summary.provider)}</span>}
        </div>
    );
}

const columns: DataTableColumn<ChurchRow>[] = [
    {
        accessorKey: "name",
        header: () => <Header column="name" />,
        // No prefetch: opening a Church records the visit (src/app/(app)/[church]/current-church.ts)
        cell: ({ row }) => (
            <Link
                href={pathOf(row.original.slug)}
                prefetch={false}
                className="inline-block py-1 font-medium underline-offset-4 hover:underline">
                {row.original.name}
            </Link>
        ),
    },
    {
        accessorKey: "activePersonCount",
        header: () => <Header column="activePersons" />,
        cell: ({ row }) => <ActivePersonCount count={row.original.activePersonCount} />,
    },
    {
        accessorKey: "administratorCount",
        header: () => <Header column="administrators" />,
        cell: ({ row }) => <AdministratorCount count={row.original.administratorCount} />,
    },
    {
        accessorKey: "active",
        header: () => <Header column="status" />,
        cell: ({ row }) => <StatusBadge church={row.original} />,
    },
    {
        id: "whatsapp",
        header: () => <WhatsAppHeader />,
        cell: ({ row }) => <WhatsAppStatus summary={row.original.whatsApp} />,
    },
    {
        id: "country",
        accessorKey: "countryName",
        header: () => <Header column="country" />,
    },
    {
        accessorKey: "slug",
        header: () => <Header column="slug" />,
        cell: ({ row }) => (
            <span translate="no" className="font-mono text-sm">
                {pathOf(row.original.slug)}
            </span>
        ),
    },
    {
        accessorKey: "createdAt",
        header: () => <Header column="createdAt" />,
        cell: ({ row }) => <DateTime value={row.original.createdAt} />,
    },
    { id: "actions", header: () => <Header column="actions" />, cell: ({ row }) => <ActionsCell church={row.original} /> },
];

export function ChurchesTable({ data, pagination, sort, filtered = false }: ChurchesTableProps) {
    const t = useTranslations("Churches");
    const call = useServerAction();
    const addressWith = useAddressWith();
    const confirmDeactivate = useConfirmDialog();
    const confirmDelete = useConfirmDialog();
    const [deactivating, setDeactivating] = useState<ChurchActionRow | null>(null);
    const [deleting, setDeleting] = useState<ChurchActionRow | null>(null);

    const handlers: ChurchDialogHandlers = {
        onDeactivate: (church) => {
            setDeactivating(church);
            confirmDeactivate.show();
        },
        onDelete: (church) => {
            setDeleting(church);
            confirmDelete.show();
        },
    };

    return (
        <ChurchDialogContext value={handlers}>
            <AddressDataTable
                columns={columns}
                data={data}
                emptyMessage={
                    filtered ? (
                        <NothingInFilter clearHref={addressWith({ search: null, page: null })}>{t("noResults")}</NothingInFilter>
                    ) : (
                        <NothingYet>{t("emptyTitle")}</NothingYet>
                    )
                }
                pagination={pagination}
                sort={{ value: sort, fields: ["name", "slug", "country", "createdAt"] }}
            />
            {deactivating && (
                <ConfirmDialog
                    open={confirmDeactivate.open}
                    onOpenChange={confirmDeactivate.onOpenChange}
                    title={t("deactivateTitle", { name: deactivating.name })}
                    description={t("deactivateDescription")}
                    confirmLabel={t("deactivate")}
                    onConfirm={async () => {
                        const result = await call(setChurchActiveAction, deactivating.id, false, deactivating.updatedAt);
                        if (result.ok) toast.success(t("deactivated", { name: deactivating.name }));
                        return result;
                    }}
                />
            )}
            {deleting && (
                <TypedConfirmDialog
                    open={confirmDelete.open}
                    onOpenChange={confirmDelete.onOpenChange}
                    title={t("deleteTitle", { name: deleting.name })}
                    description={t("deleteDescription")}
                    expected={deleting.name}
                    label={t("deleteConfirmLabel")}
                    hint={t("deleteConfirmHint", { name: deleting.name })}
                    confirmLabel={t("deleteForGood")}
                    pendingLabel={t("deleting")}
                    onConfirm={async (name) => {
                        const result = await call(deleteChurchAction, deleting.id, { name });
                        if (result.ok) toast.success(t("deleted", { name: deleting.name }));
                        return result;
                    }}
                />
            )}
        </ChurchDialogContext>
    );
}
