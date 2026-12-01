"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { archivePositionAction } from "./position-actions";

type Props = { churchId: string; ministryId: string; id: string; name: string; version: string };

export function ArchivePositionButton({ churchId, ministryId, id, name, version }: Props) {
    const t = useTranslations("Positions");
    const confirm = useConfirmDialog();
    const [expectedVersion, setExpectedVersion] = useState(version);

    async function archive() {
        const result = await archivePositionAction(churchId, ministryId, id, expectedVersion);
        if (!result.ok) return void toast.error(result.error);
        toast.success(t("archived"));
    }

    return (
        <>
            <Button
                variant="outline"
                size="sm"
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
