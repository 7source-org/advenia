"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import type { Pagination } from "@/components/pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "@/components/user-avatar";
import { useServerAction } from "@/hooks/use-server-action";
import { removeMinistryLeaderAction } from "../actions";
import type { LeaderRow } from "./ministry-page-rows";
import { PagedPeople } from "./paged-people";
import { StepDown } from "./step-down";

type LeadersListProps = {
    churchId: string;
    ministryId: string;
    ministryName: string;
    titleId: string;
    rows: LeaderRow[];
    pagination: Pagination;
    canManage: boolean;
};

/** A page of the Ministry's leaders, with one question for the whole list: naming again is someone else's call. */
export function LeadersList({ churchId, ministryId, ministryName, titleId, rows, pagination, canManage }: LeadersListProps) {
    const t = useTranslations("Ministries");
    const tPeople = useTranslations("People");
    const call = useServerAction();
    const confirm = useConfirmDialog();
    // Kept while the dialog closes: by then their row is gone
    const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);

    async function remove({ id, name }: { id: string; name: string }) {
        const result = await call(removeMinistryLeaderAction, churchId, ministryId, id);
        if (result.ok) toast.success(t("leaderRemoved", { name, ministry: ministryName }));
        return result;
    }

    return (
        <>
            <PagedPeople titleId={titleId} rows={rows} pagination={pagination} pageParam="leadersPage" emptyMessage={t("noLeader")}>
                {(leader) => (
                    <>
                        <UserAvatar user={{ name: leader.name, image: leader.photo }} />
                        <span className="min-w-0 flex-1 break-words">
                            {leader.name}
                            {leader.minor && (
                                <Badge variant="secondary" className="ml-2">
                                    {tPeople("minor")}
                                </Badge>
                            )}
                            {leader.self && <span className="ml-1 text-muted-foreground">{t("you")}</span>}
                        </span>
                        {canManage &&
                            (leader.self ? (
                                <StepDown churchId={churchId} ministryId={ministryId} ministryName={ministryName} personId={leader.id} />
                            ) : (
                                <Button
                                    variant="outline"
                                    size="sm"
                                    aria-haspopup="dialog"
                                    aria-label={t("removeLeaderFor", { name: leader.name })}
                                    onClick={() => {
                                        setRemoving(leader);
                                        confirm.show();
                                    }}>
                                    {t("removeLeader")}
                                </Button>
                            ))}
                    </>
                )}
            </PagedPeople>
            {removing && (
                <ConfirmDialog
                    open={confirm.open}
                    onOpenChange={confirm.onOpenChange}
                    title={t("removeLeaderTitle", { name: removing.name, ministry: ministryName })}
                    description={t("removeLeaderDescription")}
                    confirmLabel={t("removeLeaderConfirm")}
                    destructive
                    onConfirm={() => remove(removing)}
                />
            )}
        </>
    );
}
