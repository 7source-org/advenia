"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { RowVerb } from "@/components/row-verb";
import { Button } from "@/components/ui/button";
import { useServerAction } from "@/hooks/use-server-action";
import { changeServiceLifecycleAction } from "./actions";

export function ServiceLifecycleButtons({
    churchId,
    id,
    name,
    cancelled,
    isSeriesOccurrence,
    version,
}: {
    churchId: string;
    id: string;
    name: string;
    cancelled: boolean;
    isSeriesOccurrence: boolean;
    version: string;
}) {
    const t = useTranslations("Services");
    const call = useServerAction();
    const [action, setAction] = useState<"cancel" | "reopen" | "delete" | null>(null);
    const statusAction = cancelled ? "reopen" : "cancel";

    return (
        <>
            <Button variant="outline" size="sm" onClick={() => setAction(statusAction)}>
                <RowVerb of={name}>{t(statusAction)}</RowVerb>
            </Button>
            <Button variant="destructive" size="sm" onClick={() => setAction("delete")}>
                <RowVerb of={name}>{t("delete")}</RowVerb>
            </Button>
            {action && (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => {
                        if (!open) setAction(null);
                    }}
                    title={t(`${action}Title`, { name })}
                    description={t(action === "delete" && isSeriesOccurrence ? "deleteOccurrenceDescription" : `${action}Description`)}
                    confirmLabel={t(action)}
                    destructive={action !== "reopen"}
                    onConfirm={async () => {
                        const result = await call(changeServiceLifecycleAction, churchId, id, action, version);
                        if (!result.ok) return result;
                        toast.success(t(`${action}Success`));
                        return result;
                    }}
                />
            )}
        </>
    );
}
