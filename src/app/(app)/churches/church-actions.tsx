"use client";

import { MoreHorizontalIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { TypedConfirmDialog } from "@/components/typed-confirm-dialog";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { awaitsFirstActivation } from "@/features/churches/schemas";
import { deleteChurchAction, setChurchActiveAction } from "./actions";
import type { ChurchRow } from "./church-row";

type ChurchActionsProps = {
    church: Pick<ChurchRow, "id" | "name" | "active" | "updatedAt" | "importedAt" | "importActivatedAt">;
};

/** The Instance administrator's acts on one Church of the list: deactivate or reactivate it, or delete it for good. */
export function ChurchActions({ church }: ChurchActionsProps) {
    const t = useTranslations("Churches");
    const [pending, startTransition] = useTransition();
    const confirmDeactivate = useConfirmDialog();
    const confirmDelete = useConfirmDialog();

    // An imported Church's first activation invites those who were its administrators
    const invites = awaitsFirstActivation(church);

    async function setActive(active: boolean) {
        const result = await setChurchActiveAction(church.id, active, church.updatedAt);
        const done = !active ? "deactivated" : invites ? "importedActivated" : "reactivated";
        if (result.ok) toast.success(t(done, { name: church.name }));
        return result;
    }
    const activate = () =>
        startTransition(async () => {
            const result = await setActive(true);
            if (!result.ok) toast.error(result.error);
        });

    async function remove(name: string) {
        const result = await deleteChurchAction(church.id, { name });
        if (result.ok) toast.success(t("deleted", { name: church.name }));
        return result;
    }

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger
                    render={<Button variant="ghost" size="icon" disabled={pending} aria-label={t("actionsFor", { name: church.name })} />}>
                    <MoreHorizontalIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    {church.active ? (
                        <DropdownMenuItem onClick={confirmDeactivate.show}>{t("deactivate")}</DropdownMenuItem>
                    ) : (
                        <DropdownMenuItem onClick={activate}>{t(invites ? "activateImported" : "reactivate")}</DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={confirmDelete.show}>
                        {t("delete")}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
            <ConfirmDialog
                open={confirmDeactivate.open}
                onOpenChange={confirmDeactivate.onOpenChange}
                title={t("deactivateTitle", { name: church.name })}
                description={t("deactivateDescription")}
                confirmLabel={t("deactivate")}
                onConfirm={() => setActive(false)}
            />
            <TypedConfirmDialog
                open={confirmDelete.open}
                onOpenChange={confirmDelete.onOpenChange}
                title={t("deleteTitle", { name: church.name })}
                description={t("deleteDescription")}
                expected={church.name}
                label={t("deleteConfirmLabel")}
                hint={t("deleteConfirmHint", { name: church.name })}
                confirmLabel={t("deleteForGood")}
                pendingLabel={t("deleting")}
                onConfirm={remove}
            />
        </>
    );
}
