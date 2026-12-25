"use client";

import { PencilIcon, Trash2Icon } from "lucide-react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import type { ConfirmResult } from "@/hooks/use-confirm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Unavailability } from "@/features/unavailability/schemas";
import { describeUnavailability } from "./describe-unavailability";

type UnavailabilityListProps = {
    unavailabilities: Unavailability[];
    /** The badge of the person's own: "Holds in all your Churches" for the person, "Declared by the person" for a leader */
    ownBadge: string;
    onEdit: (unavailability: Unavailability) => void;
    /** Deletes, telling a success itself; a refusal is shown in the question */
    onDelete: (unavailability: Unavailability) => Promise<ConfirmResult>;
};

/** Unavailabilities with where each holds, its reason, and Edit and Delete on those the reader may change. */
export function UnavailabilityList({ unavailabilities, ownBadge, onEdit, onDelete }: UnavailabilityListProps) {
    const t = useTranslations("Unavailability");
    const format = useFormatter();
    const now = useNow();
    const [deleting, setDeleting] = useState<Unavailability | null>(null);

    if (unavailabilities.length === 0) return <p className="text-sm text-muted-foreground">{t("empty")}</p>;

    return (
        <>
            <ul className="divide-y">
                {unavailabilities.map((unavailability) => {
                    const period = describeUnavailability(format, t, unavailability, now);
                    return (
                        <li key={unavailability.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                            <div className="flex min-w-0 flex-col gap-1">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-medium">{period}</span>
                                    {unavailability.church ? (
                                        <Badge variant="outline">{t("scopeChurch", { church: unavailability.church.name })}</Badge>
                                    ) : (
                                        <Badge variant="secondary">{ownBadge}</Badge>
                                    )}
                                </div>
                                {unavailability.reason && (
                                    <p className="text-sm text-muted-foreground">{t("reasonLine", { reason: unavailability.reason })}</p>
                                )}
                            </div>
                            {unavailability.editable ? (
                                <div className="flex gap-1">
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        aria-label={t("editLabel", { period })}
                                        onClick={() => onEdit(unavailability)}>
                                        <PencilIcon aria-hidden />
                                        {t("edit")}
                                    </Button>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        aria-label={t("deleteLabel", { period })}
                                        onClick={() => setDeleting(unavailability)}>
                                        <Trash2Icon aria-hidden />
                                        {t("delete")}
                                    </Button>
                                </div>
                            ) : (
                                <span className="text-xs text-muted-foreground">{t("onlyPersonEdits")}</span>
                            )}
                        </li>
                    );
                })}
            </ul>
            <ConfirmDialog
                open={deleting !== null}
                onOpenChange={(open) => !open && setDeleting(null)}
                title={t("deleteTitle")}
                description={t("deleteDescription")}
                confirmLabel={t("delete")}
                destructive
                onConfirm={async () => (deleting ? onDelete(deleting) : { ok: true })}
            />
        </>
    );
}
