"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { useServerAction } from "@/hooks/use-server-action";
import { archivePositionAction } from "./position-actions";

type Props = { churchId: string; ministryId: string; id: string; name: string; version: string };

export function ArchivePositionButton({ churchId, ministryId, id, name, version }: Props) {
    const t = useTranslations("Positions");
    const call = useServerAction();
    const confirm = useConfirmDialog();
    const [expectedVersion, setExpectedVersion] = useState(version);

    async function archive() {
        const result = await call(archivePositionAction, churchId, ministryId, id, expectedVersion);
        if (!result.ok) return result;
        toast.success(t("archived"));
        return result;
    }

    return (
        <>
            <Button
                variant="outline"
                size="sm"
                aria-label={t("archiveNamed", { name })}
                onClick={() => {
                    setExpectedVersion(version);
                    confirm.show();
                }}>
                {t("archive")}
            </Button>
            <ConfirmDialog
                open={confirm.open}
                onOpenChange={confirm.onOpenChange}
                title={t("archiveTitle", { name })}
                description={t("archiveDescription")}
                confirmLabel={t("archive")}
                destructive
                onConfirm={archive}
            />
        </>
    );
}
