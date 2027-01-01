"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useMemo, useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { AddressDataTable, type DataTableColumn, ProseCell } from "@/components/data-table";
import { NothingYet } from "@/components/empty-state";
import { PendingButton } from "@/components/pending-button";
import { Badge } from "@/components/ui/badge";
import { useServerAction } from "@/hooks/use-server-action";
import type { Paginated } from "@/lib/api/pagination";
import { redeliverWebhookAction } from "../actions";
import type { DeliveryRow } from "./delivery-row";

type Column = "columnEvent" | "columnStatus" | "columnResponse" | "columnAttempts" | "columnDate" | "actions";

function Header({ column }: { column: Column }) {
    const t = useTranslations("Webhooks");
    return t(column);
}

const statusLabel = { pending: "statusPending", succeeded: "statusSucceeded", failed: "statusFailed" } as const;
const statusVariant = { pending: "warning", succeeded: "success", failed: "destructive" } as const;

function DeliveryStatus({ status }: { status: DeliveryRow["status"] }) {
    const t = useTranslations("Webhooks");
    return <Badge variant={statusVariant[status]}>{t(statusLabel[status])}</Badge>;
}

function Response({ delivery }: { delivery: DeliveryRow }) {
    const t = useTranslations("Webhooks");
    return (
        <div className="flex flex-col gap-1 text-base">
            <span>{delivery.responseStatus ?? <span className="text-muted-foreground">{t("noResponse")}</span>}</span>
            {delivery.lastError && <ProseCell className="text-sm text-muted-foreground">{delivery.lastError}</ProseCell>}
        </div>
    );
}

function Attempts({ value }: { value: number }) {
    const format = useFormatter();
    return <span className="tabular-nums">{format.number(value)}</span>;
}

function CreatedAt({ value }: { value: Date }) {
    const format = useFormatter();
    return format.dateTime(value, "tableTime");
}

function Redeliver({ churchId, endpointId, delivery }: { churchId: string; endpointId: string; delivery: DeliveryRow }) {
    const t = useTranslations("Webhooks");
    const call = useServerAction();
    const [pending, startTransition] = useTransition();
    if (delivery.status === "pending") return null;

    return (
        <PendingButton
            variant="ghost"
            size="sm"
            pending={pending}
            onClick={() =>
                startTransition(async () => {
                    const result = await call(redeliverWebhookAction, churchId, endpointId, delivery.id);
                    if (result.ok) toast.success(t("redelivered"));
                    else toastFailure(result);
                })
            }>
            {t("redeliver")}
        </PendingButton>
    );
}

const columnsFor = (churchId: string, endpointId: string, canManage: boolean): DataTableColumn<DeliveryRow>[] => [
    {
        accessorKey: "eventType",
        header: () => <Header column="columnEvent" />,
        cell: ({ row }) => (
            <code translate="no" className="text-sm">
                {row.original.eventType}
            </code>
        ),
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
    {
        accessorKey: "attempts",
        header: () => <Header column="columnAttempts" />,
        cell: ({ row }) => <Attempts value={row.original.attempts} />,
    },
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

type DeliveriesTableProps = {
    churchId: string;
    /** false: read-only — no "Redeliver" */
    canManage: boolean;
    endpointId: string;
    data: DeliveryRow[];
    pagination: Paginated<DeliveryRow>["pagination"];
};

export function DeliveriesTable({ churchId, canManage, endpointId, data, pagination }: DeliveriesTableProps) {
    const t = useTranslations("Webhooks");
    const columns = useMemo(() => columnsFor(churchId, endpointId, canManage), [churchId, endpointId, canManage]);
    return (
        <AddressDataTable
            columns={columns}
            data={data}
            pagination={pagination}
            emptyMessage={<NothingYet>{t("noDeliveries")}</NothingYet>}
        />
    );
}
