"use client";

import { useFormatter, useTranslations } from "next-intl";
import { createContext, use, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { ClientDataTable, type DataTableColumn } from "@/components/data-table";
import { NothingYet } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ApiKeySummary } from "@/features/api-keys/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { revokeApiKeyAction } from "./actions";

type HeaderKey = "columnName" | "columnKey" | "columnAccess" | "columnCreated" | "columnExpires" | "columnLastUsed" | "actions";

type ApiKeyDialogHandlers = { onRevoke: (key: ApiKeySummary) => void };
const ApiKeyDialogContext = createContext<ApiKeyDialogHandlers | null>(null);

// Headers and cells render components so they can use translations and the locale-aware formatter
const columns: DataTableColumn<ApiKeySummary>[] = [
    { accessorKey: "name", header: () => <Header label="columnName" /> },
    {
        accessorKey: "start",
        header: () => <Header label="columnKey" />,
        cell: ({ row }) => (
            <code translate="no" className="text-xs">
                {row.original.start}…
            </code>
        ),
    },
    {
        accessorKey: "access",
        header: () => <Header label="columnAccess" />,
        cell: ({ row }) => <AccessCell access={row.original.access} />,
    },
    {
        accessorKey: "createdAt",
        header: () => <Header label="columnCreated" />,
        cell: ({ row }) => <DateCell value={row.original.createdAt} />,
    },
    {
        accessorKey: "expiresAt",
        header: () => <Header label="columnExpires" />,
        cell: ({ row }) => <DateCell value={row.original.expiresAt} fallback="never" />,
    },
    {
        accessorKey: "lastUsedAt",
        header: () => <Header label="columnLastUsed" />,
        cell: ({ row }) => <DateCell value={row.original.lastUsedAt} fallback="neverUsed" />,
    },
    {
        id: "actions",
        header: () => <Header label="actions" />,
        enableSorting: false,
        cell: ({ row }) => <RevokeButton apiKey={row.original} />,
    },
];

function Header({ label }: { label: HeaderKey }) {
    const t = useTranslations("ApiKeys");
    return t(label);
}

function AccessCell({ access }: { access: ApiKeySummary["access"] }) {
    const t = useTranslations("ApiKeys");
    return <Badge variant={access === "write" ? "default" : "secondary"}>{access === "write" ? t("accessWrite") : t("accessRead")}</Badge>;
}

function DateCell({ value, fallback }: { value: Date | null; fallback?: "never" | "neverUsed" }) {
    const t = useTranslations("ApiKeys");
    const format = useFormatter();
    if (!value) return <span className="text-muted-foreground">{fallback ? t(fallback) : "—"}</span>;
    return format.dateTime(value, "table");
}

function RevokeButton({ apiKey }: { apiKey: ApiKeySummary }) {
    const t = useTranslations("ApiKeys");
    const handlers = use(ApiKeyDialogContext);

    return (
        <Button
            variant="ghost"
            size="sm"
            className="text-destructive"
            onClick={() => handlers?.onRevoke(apiKey)}
            aria-label={`${t("revoke")} ${apiKey.name ?? ""}`}>
            {t("revoke")}
        </Button>
    );
}

export function ApiKeysTable({ data }: { data: ApiKeySummary[] }) {
    const t = useTranslations("ApiKeys");
    const call = useServerAction();
    const confirm = useConfirmDialog();
    const [revoking, setRevoking] = useState<ApiKeySummary | null>(null);

    const handlers: ApiKeyDialogHandlers = {
        onRevoke: (apiKey) => {
            setRevoking(apiKey);
            confirm.show();
        },
    };

    return (
        <ApiKeyDialogContext value={handlers}>
            <ClientDataTable columns={columns} data={data} emptyMessage={<NothingYet>{t("empty")}</NothingYet>} />
            {revoking && (
                <ConfirmDialog
                    open={confirm.open}
                    onOpenChange={confirm.onOpenChange}
                    title={t("revokeTitle")}
                    description={t("revokeDescription")}
                    confirmLabel={t("revoke")}
                    destructive
                    onConfirm={async () => {
                        const result = await call(revokeApiKeyAction, revoking.id);
                        if (result.ok) toast.success(t("revoked"));
                        return result;
                    }}
                />
            )}
        </ApiKeyDialogContext>
    );
}
