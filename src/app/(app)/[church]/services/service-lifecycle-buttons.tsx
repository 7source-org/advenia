"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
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
    const [action, setAction] = useState<"cancel" | "reopen" | "delete" | null>(null);
    const statusAction = cancelled ? "reopen" : "cancel";

    return (
        <>
            <Button variant="outline" onClick={() => setAction(statusAction)}>
                {t(statusAction)}
            </Button>
            <Button variant="outline" onClick={() => setAction("delete")}>
                {t("delete")}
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
                        const result = await changeServiceLifecycleAction(churchId, id, action, version);
                        if (!result.ok) return result;
                        toast.success(t(`${action}Success`));
                        return result;
                    }}
                />
            )}
        </>
    );
}
