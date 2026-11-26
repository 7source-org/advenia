"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { WebhookDelivery } from "@/features/webhooks/schemas";
import type { Paginated } from "@/lib/api/pagination";
import { redeliverWebhookAction } from "../actions";

type Column = "columnEvent" | "columnStatus" | "columnResponse" | "columnAttempts" | "columnDate" | "actions";

function Header({ column }: { column: Column }) {
    const t = useTranslations("Webhooks");
    return t(column);
}

const statusLabel = { pending: "statusPending", succeeded: "statusSucceeded", failed: "statusFailed" } as const;
const statusVariant = { pending: "outline", succeeded: "default", failed: "destructive" } as const;

function DeliveryStatus({ status }: { status: WebhookDelivery["status"] }) {
    const t = useTranslations("Webhooks");
    return <Badge variant={statusVariant[status]}>{t(statusLabel[status])}</Badge>;
}

function Response({ delivery }: { delivery: WebhookDelivery }) {
    const t = useTranslations("Webhooks");
    return (
        <span className="text-sm" title={delivery.lastError ?? undefined}>
            {delivery.responseStatus ?? <span className="text-muted-foreground">{t("noResponse")}</span>}
        </span>
    );
}

function CreatedAt({ value }: { value: Date }) {
    const format = useFormatter();
    return format.dateTime(value, { dateStyle: "short", timeStyle: "medium" });
}

function Redeliver({ churchId, endpointId, delivery }: { churchId: string; endpointId: string; delivery: WebhookDelivery }) {
    const t = useTranslations("Webhooks");
    const [pending, startTransition] = useTransition();
    if (delivery.status === "pending") return null;

    return (
        <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() =>
                startTransition(async () => {
                    const result = await redeliverWebhookAction(churchId, endpointId, delivery.id);
                    if (result.ok) toast.success(t("redelivered"));
                    else toast.error(result.error);
                })
            }>
            {t("redeliver")}
        </Button>
    );
}

type DeliveriesTableProps = {
    churchId: string;
    /** false: read-only — no "Redeliver" */
    canManage: boolean;
    endpointId: string;
    data: WebhookDelivery[];
    pagination: Paginated<WebhookDelivery>["pagination"];
};

export function DeliveriesTable({ churchId, canManage, endpointId, data, pagination }: DeliveriesTableProps) {
    const t = useTranslations("Webhooks");
    const columns: DataTableColumn<WebhookDelivery>[] = [
        {
            accessorKey: "eventType",
            header: () => <Header column="columnEvent" />,
            cell: ({ row }) => <code className="text-xs">{row.original.eventType}</code>,
        },
        {
            accessorKey: "status",
            header: () => <Header column="columnStatus" />,
            cell: ({ row }) => <DeliveryStatus status={row.original.status} />,
        },
        {
            accessorKey: "responseStatus",
            header: () => <Header column="columnResponse" />,
            cell: ({ row }) => <Response delivery={row.original} />,
        },
        { accessorKey: "attempts", header: () => <Header column="columnAttempts" /> },
        {
            accessorKey: "createdAt",
            header: () => <Header column="columnDate" />,
            cell: ({ row }) => <CreatedAt value={row.original.createdAt} />,
        },
        {
            id: "actions",
            header: () => <Header column="actions" />,
            enableSorting: false,
            cell: ({ row }) => (canManage ? <Redeliver churchId={churchId} endpointId={endpointId} delivery={row.original} /> : null),
        },
    ];
    return <DataTable columns={columns} data={data} serverPagination={pagination} emptyMessage={t("noDeliveries")} />;
}
