"use client";

import { MoreHorizontalIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { awaitsFirstActivation } from "@/features/churches/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { setChurchActiveAction } from "./actions";
import type { ChurchRow } from "./church-row";

export type ChurchActionRow = Pick<ChurchRow, "id" | "name" | "active" | "updatedAt" | "importedAt" | "importActivatedAt">;

type ChurchActionsProps = {
    church: ChurchActionRow;
    onDeactivate: (church: ChurchActionRow) => void;
    onDelete: (church: ChurchActionRow) => void;
};

/** The Instance administrator's acts on one Church of the list: deactivate or reactivate it, or delete it for good. */
export function ChurchActions({ church, onDeactivate, onDelete }: ChurchActionsProps) {
    const t = useTranslations("Churches");
    const call = useServerAction();
    const [pending, startTransition] = useTransition();

    // An imported Church's first activation invites those who were its administrators
    const invites = awaitsFirstActivation(church);

    const activate = () =>
        startTransition(async () => {
            const result = await call(setChurchActiveAction, church.id, true, church.updatedAt);
            if (result.ok) toast.success(t(invites ? "importedActivated" : "reactivated", { name: church.name }));
            else toastFailure(result);
        });

    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={<Button variant="ghost" size="icon" disabled={pending} aria-label={t("actionsFor", { name: church.name })} />}>
                <MoreHorizontalIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
                {church.active ? (
                    <DropdownMenuItem onClick={() => onDeactivate(church)}>{t("deactivate")}</DropdownMenuItem>
                ) : (
                    <DropdownMenuItem onClick={activate}>{t(invites ? "activateImported" : "reactivate")}</DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={() => onDelete(church)}>
                    {t("delete")}
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
