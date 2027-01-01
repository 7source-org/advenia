"use client";

import { useFormatter, useTranslations } from "next-intl";
import { createContext, use, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { AddressDataTable, type DataTableColumn } from "@/components/data-table";
import { NothingInFilter, NothingYet } from "@/components/empty-state";
import { formatNotifiedDate } from "@/components/format-notified-date";
import { useAddressWith } from "@/components/pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { type DeliveryLogEntry, assignmentRole, resendDeliveryReason, whatsAppDeliveryReason } from "@/features/notifications/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import type { Paginated } from "@/lib/api/pagination";
import { resendDeliveryAction } from "./actions";

type Column = "columnTime" | "columnRecipient" | "columnKind" | "columnChannel" | "columnStatus" | "columnAssignments" | "columnActions";

type DeliveryLogDialogHandlers = { onResend: (entry: DeliveryLogEntry) => void };
const DeliveryLogDialogContext = createContext<DeliveryLogDialogHandlers | null>(null);

function Header({ column }: { column: Column }) {
    const t = useTranslations("DeliveryLog");
    return t(column);
}

function When({ entry }: { entry: DeliveryLogEntry }) {
    const format = useFormatter();
    return <span className="whitespace-nowrap">{format.dateTime(entry.createdAt, "tableTime")}</span>;
}

/** Who it went to: the Person by name ("Removed person" once gone), or their Guardian; the address to those who may read it. */
function Recipient({ entry: { recipient } }: { entry: DeliveryLogEntry }) {
    const t = useTranslations("DeliveryLog");
    const name = recipient.name ?? t("removedPerson");
    return (
        <div className="flex min-w-0 flex-col">
            <span className={recipient.name ? undefined : "text-muted-foreground"}>
                {recipient.kind === "guardian" ? t("guardianOf", { name }) : name}
            </span>
            {recipient.address && <span className="text-sm break-all text-muted-foreground">{recipient.address}</span>}
        </div>
    );
}

function Kind({ entry }: { entry: DeliveryLogEntry }) {
    const t = useTranslations("DeliveryLog");
    return <span>{t(`kinds.${entry.kind}`)}</span>;
}

function Channel({ entry }: { entry: DeliveryLogEntry }) {
    const t = useTranslations("DeliveryLog");
    return t(`channels.${entry.channel}`);
}

function Status({ entry }: { entry: DeliveryLogEntry }) {
    const t = useTranslations("DeliveryLog");
    const variant = entry.status === "failed" ? "destructive" : entry.status === "sent" ? "secondary" : "outline";
    const reason = (entry.channel === "whatsapp" ? whatsAppDeliveryReason : resendDeliveryReason).safeParse(entry.error);
    const confirmed = entry.emailDeliveryStatus === "delivered";
    return (
        <div className="flex max-w-xs flex-col items-start gap-1">
            {(!confirmed || entry.status === "sent") && <Badge variant={variant}>{t(`statuses.${entry.status}`)}</Badge>}
            {entry.emailDeliveryStatus && (
                <Badge variant={entry.emailDeliveryStatus === "failed" ? "destructive" : "outline"}>
                    {t(`emailDeliveryStatuses.${entry.emailDeliveryStatus}`)}
                </Badge>
            )}
            {entry.error && !confirmed && (
                <span className="text-sm break-words text-muted-foreground">
                    {reason.success ? t(`reasons.${reason.data}`) : entry.error}
                </span>
            )}
        </div>
    );
}

/** The Assignments it stated that the reader may see: date, Ministry and Position. */
function Assignments({ entry }: { entry: DeliveryLogEntry }) {
    const format = useFormatter();
    if (!entry.assignments.length) return <span className="text-muted-foreground">—</span>;
    return (
        <ul className="flex flex-col gap-0.5 text-base">
            {entry.assignments.map((item) => (
                <li key={`${item.assignmentId}:${item.change}`}>
                    {formatNotifiedDate(format, item, "table") ?? "—"}
                    {" · "}
                    {assignmentRole(item)}
                </li>
            ))}
        </ul>
    );
}

function Resend({ entry }: { entry: DeliveryLogEntry }) {
    const t = useTranslations("DeliveryLog");
    const handlers = use(DeliveryLogDialogContext);
    if (!entry.canResend) return null;
    return (
        <Button type="button" size="sm" variant="outline" onClick={() => handlers?.onResend(entry)}>
            {t("resend")}
        </Button>
    );
}

const columns: DataTableColumn<DeliveryLogEntry>[] = [
    {
        id: "createdAt",
        header: () => <Header column="columnTime" />,
        enableSorting: false,
        cell: ({ row }) => <When entry={row.original} />,
    },
    {
        id: "recipient",
        header: () => <Header column="columnRecipient" />,
        enableSorting: false,
        cell: ({ row }) => <Recipient entry={row.original} />,
    },
    {
        id: "kind",
        header: () => <Header column="columnKind" />,
        enableSorting: false,
        cell: ({ row }) => <Kind entry={row.original} />,
    },
    {
        id: "channel",
        header: () => <Header column="columnChannel" />,
        enableSorting: false,
        cell: ({ row }) => <Channel entry={row.original} />,
    },
    {
        id: "status",
        header: () => <Header column="columnStatus" />,
        enableSorting: false,
        cell: ({ row }) => <Status entry={row.original} />,
    },
    {
        id: "assignments",
        header: () => <Header column="columnAssignments" />,
        enableSorting: false,
        cell: ({ row }) => <Assignments entry={row.original} />,
    },
    {
        id: "actions",
        header: () => (
            <span className="sr-only">
                <Header column="columnActions" />
            </span>
        ),
        enableSorting: false,
        cell: ({ row }) => <Resend entry={row.original} />,
    },
];

type DeliveryLogTableProps = {
    churchId: string;
    data: DeliveryLogEntry[];
    pagination: Paginated<DeliveryLogEntry>["pagination"];
    filtered?: boolean;
};

export function DeliveryLogTable({ churchId, data, pagination, filtered = false }: DeliveryLogTableProps) {
    const t = useTranslations("DeliveryLog");
    const call = useServerAction();
    const addressWith = useAddressWith();
    const confirm = useConfirmDialog();
    const [resending, setResending] = useState<DeliveryLogEntry | null>(null);

    const handlers: DeliveryLogDialogHandlers = {
        onResend: (entry) => {
            setResending(entry);
            confirm.show();
        },
    };

    return (
        <DeliveryLogDialogContext value={handlers}>
            <AddressDataTable
                columns={columns}
                data={data}
                pagination={pagination}
                emptyMessage={
                    filtered ? (
                        <NothingInFilter clearHref={addressWith({ from: null, to: null, status: null, ministryId: null, page: null })}>
                            {t("noResults")}
                        </NothingInFilter>
                    ) : (
                        <NothingYet>{t("empty")}</NothingYet>
                    )
                }
            />
            {resending && (
                <ConfirmDialog
                    {...confirm}
                    title={t("resendTitle")}
                    description={t("resendDescription", { name: resending.recipient.name ?? t("removedPerson") })}
                    confirmLabel={t("resend")}
                    onConfirm={async () => {
                        const result = await call(resendDeliveryAction, churchId, resending.id);
                        if (result.ok) toast.success(t("resent", { count: result.data.resent }));
                        return result;
                    }}
                />
            )}
        </DeliveryLogDialogContext>
    );
}
