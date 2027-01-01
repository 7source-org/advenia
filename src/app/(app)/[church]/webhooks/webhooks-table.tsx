"use client";

import { MoreHorizontalIcon } from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { createContext, use, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { AddressDataTable, type DataTableColumn } from "@/components/data-table";
import { NothingYet } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { WebhookEndpoint } from "@/features/webhooks/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import type { ActionResult } from "@/lib/action";
import type { Paginated } from "@/lib/api/pagination";
import { deleteWebhookAction, sendTestWebhookAction, updateWebhookAction } from "./actions";

/** An endpoint as the page sends it: its version (updatedAt) as ISO, sent back to update it safely. */
type EndpointRow = Omit<WebhookEndpoint, "updatedAt"> & { updatedAt: string };

type ChurchRef = { id: string; slug: string };

type WebhookDialogHandlers = { onDelete: (endpoint: EndpointRow) => void };
const WebhookDialogContext = createContext<WebhookDialogHandlers | null>(null);

type Column = "columnUrl" | "columnEvents" | "columnStatus" | "columnCreated" | "actions";

function Header({ column }: { column: Column }) {
    const t = useTranslations("Webhooks");
    return t(column);
}

export function StatusBadge({ active }: { active: boolean }) {
    const t = useTranslations("Webhooks");
    return <Badge variant={active ? "success" : "outline"}>{active ? t("active") : t("paused")}</Badge>;
}

function CreatedAt({ value }: { value: Date }) {
    const format = useFormatter();
    return format.dateTime(value, "table");
}

function EndpointActions({ church, endpoint, canManage }: { church: ChurchRef; endpoint: EndpointRow; canManage: boolean }) {
    const t = useTranslations("Webhooks");
    const call = useServerAction();
    const handlers = use(WebhookDialogContext);
    const [pending, startTransition] = useTransition();

    const run = (action: () => Promise<ActionResult>, success: string) =>
        startTransition(async () => {
            const result = await action();
            if (result.ok) toast.success(success);
            else toastFailure(result);
        });

    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={<Button variant="ghost" size="icon" disabled={pending} aria-label={t("actionsFor", { url: endpoint.url })} />}>
                <MoreHorizontalIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
                <DropdownMenuItem render={<Link href={`/${church.slug}/webhooks/${endpoint.id}`} prefetch={false} />}>
                    {t("viewDeliveries")}
                </DropdownMenuItem>
                {canManage && (
                    <>
                        <DropdownMenuItem onClick={() => run(() => call(sendTestWebhookAction, church.id, endpoint.id), t("testSent"))}>
                            {t("sendTest")}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            onClick={() =>
                                run(
                                    () =>
                                        call(updateWebhookAction, church.id, endpoint.id, { active: !endpoint.active }, endpoint.updatedAt),
                                    t("updated"),
                                )
                            }>
                            {endpoint.active ? t("pause") : t("resume")}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onClick={() => handlers?.onDelete(endpoint)}>
                            {t("delete")}
                        </DropdownMenuItem>
                    </>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

const columnsFor = (church: ChurchRef, canManage: boolean): DataTableColumn<EndpointRow>[] => [
    {
        accessorKey: "url",
        header: () => <Header column="columnUrl" />,
        cell: ({ row }) => (
            <div className="flex max-w-md flex-col">
                <Link
                    href={`/${church.slug}/webhooks/${row.original.id}`}
                    prefetch={false}
                    translate="no"
                    className="truncate font-medium underline-offset-4 hover:underline">
                    {row.original.url}
                </Link>
                {row.original.description && <span className="truncate text-sm text-muted-foreground">{row.original.description}</span>}
            </div>
        ),
    },
    {
        accessorKey: "events",
        header: () => <Header column="columnEvents" />,
        enableSorting: false,
        cell: ({ row }) => (
            <div className="flex flex-wrap gap-1">
                {row.original.events.map((type) => (
                    <Badge key={type} variant="secondary" translate="no" className="font-mono">
                        {type}
                    </Badge>
                ))}
            </div>
        ),
    },
    {
        accessorKey: "active",
        header: () => <Header column="columnStatus" />,
        cell: ({ row }) => <StatusBadge active={row.original.active} />,
    },
    {
        accessorKey: "createdAt",
        header: () => <Header column="columnCreated" />,
        cell: ({ row }) => <CreatedAt value={row.original.createdAt} />,
    },
    {
        id: "actions",
        header: () => <Header column="actions" />,
        enableSorting: false,
        cell: ({ row }) => <EndpointActions church={church} endpoint={row.original} canManage={canManage} />,
    },
];

type WebhooksTableProps = {
    church: ChurchRef;
    /** false: read-only (an Instance administrator who doesn't run the Church) — only "View deliveries" is offered */
    canManage: boolean;
    data: EndpointRow[];
    pagination: Paginated<WebhookEndpoint>["pagination"];
    sort: string;
};

export function WebhooksTable({ church, canManage, data, pagination, sort }: WebhooksTableProps) {
    const t = useTranslations("Webhooks");
    const call = useServerAction();
    const confirmDelete = useConfirmDialog();
    const [deleting, setDeleting] = useState<EndpointRow | null>(null);
    // By its values: the page sends a new `church` on every refresh
    const { id, slug } = church;
    const columns = useMemo(() => columnsFor({ id, slug }, canManage), [id, slug, canManage]);

    const handlers: WebhookDialogHandlers = {
        onDelete: (endpoint) => {
            setDeleting(endpoint);
            confirmDelete.show();
        },
    };

    return (
        <WebhookDialogContext value={handlers}>
            <AddressDataTable
                columns={columns}
                data={data}
                pagination={pagination}
                sort={{ value: sort, fields: ["url", "createdAt"] }}
                emptyMessage={<NothingYet>{t("empty")}</NothingYet>}
            />
            {deleting && (
                <ConfirmDialog
                    open={confirmDelete.open}
                    onOpenChange={confirmDelete.onOpenChange}
                    title={t("deleteTitle")}
                    description={t("deleteDescription")}
                    confirmLabel={t("delete")}
                    destructive
                    onConfirm={async () => {
                        const result = await call(deleteWebhookAction, id, deleting.id);
                        if (result.ok) toast.success(t("deleted"));
                        return result;
                    }}
                />
            )}
        </WebhookDialogContext>
    );
}
