"use client";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { UnavailabilityFormDialog } from "@/components/unavailability/unavailability-form-dialog";
import { UnavailabilityList } from "@/components/unavailability/unavailability-list";
import { Button } from "@/components/ui/button";
import type { Unavailability, UnavailabilityFormOutput } from "@/features/unavailability/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { createChurchUnavailabilityAction, deleteChurchUnavailabilityAction, updateChurchUnavailabilityAction } from "./actions";
import type { PersonView } from "./person-view";

export type PersonUnavailabilities = {
    /** Every one the viewer may see that holds for the Person here: the Church's, and the person's own read-only */
    items: Unavailability[];
    /** Whether the viewer records the Church's for this Person now (an active Link) */
    canRecord: boolean;
};

type UnavailabilityTabProps = { churchId: string; churchName: string; person: PersonView; unavailabilities: PersonUnavailabilities };

/** The Person dialog's Unavailability tab: leaders and Church administrators record the Church's for the person. */
export function UnavailabilityTab({ churchId, churchName, person, unavailabilities }: UnavailabilityTabProps) {
    const t = useTranslations("Unavailability");
    const call = useServerAction();
    const [editing, setEditing] = useState<Unavailability | "new" | null>(null);
    // As the page has it now: "Load the current version" reads the page again
    const initial = editing && editing !== "new" ? (unavailabilities.items.find(({ id }) => id === editing.id) ?? editing) : undefined;

    async function save(values: UnavailabilityFormOutput, opened?: Unavailability) {
        const result = opened
            ? await call(updateChurchUnavailabilityAction, churchId, person.id, opened.id, values, opened.updatedAt.toISOString())
            : await call(createChurchUnavailabilityAction, churchId, person.id, values);
        if (!result.ok) return result;
        toast.success(t("saved"));
        return result;
    }

    async function remove(unavailability: Unavailability) {
        const result = await call(
            deleteChurchUnavailabilityAction,
            churchId,
            person.id,
            unavailability.id,
            unavailability.updatedAt.toISOString(),
        );
        if (result.ok) toast.success(t("deleted"));
        return result;
    }

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted-foreground">
                    {person.active ? t(person.hasLogin === false ? "tabIntroNoLogin" : "tabIntro") : t("tabIntroInactive")}
                </p>
                {unavailabilities.canRecord && (
                    <Button size="sm" onClick={() => setEditing("new")}>
                        <PlusIcon aria-hidden /> {t("record")}
                    </Button>
                )}
            </div>
            <UnavailabilityList
                unavailabilities={unavailabilities.items}
                ownBadge={t("scopeOwnForLeader")}
                onEdit={setEditing}
                onDelete={remove}
            />
            <UnavailabilityFormDialog
                open={editing !== null}
                onOpenChange={(open) => !open && setEditing(null)}
                title={t("recordTitle", { name: person.name })}
                description={t("churchFormNote", { church: churchName })}
                reasonAudience={t("reasonSeenByLeaders", { name: person.name })}
                initial={initial}
                onSave={save}
            />
        </div>
    );
}
