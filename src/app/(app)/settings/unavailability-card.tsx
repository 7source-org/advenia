"use client";

import { PlusIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { UnavailabilityFormDialog } from "@/components/unavailability/unavailability-form-dialog";
import { UnavailabilityList } from "@/components/unavailability/unavailability-list";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { AffectedAssignment, Unavailability, UnavailabilityFormOutput } from "@/features/unavailability/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { createMyUnavailabilityAction, deleteMyUnavailabilityAction, updateMyUnavailabilityAction } from "./actions";
import { DeclineOfferDialog } from "./decline-offer-dialog";

type UnavailabilityCardProps = {
    unavailabilities: Unavailability[];
    /** The Churches where the person's own hold now: their leaders and administrators read the reason */
    churches: string[];
};

/** Settings → "When I can't serve": the person's own Unavailabilities and those a Church recorded for them. */
export function UnavailabilityCard({ unavailabilities, churches }: UnavailabilityCardProps) {
    const t = useTranslations("Unavailability");
    const call = useServerAction();
    const format = useFormatter();
    const [editing, setEditing] = useState<Unavailability | "new" | null>(null);
    // The published Assignments the one just saved covers: the offer to decline them
    const [offer, setOffer] = useState<AffectedAssignment[]>([]);
    // As the page has it now: "Load the current version" reads the page again
    const initial = editing && editing !== "new" ? (unavailabilities.find(({ id }) => id === editing.id) ?? editing) : undefined;
    // A Church's one is read there only; the person's own in every Church where they serve
    const audience = initial?.church
        ? t("reasonSeenByChurch", { church: initial.church.name })
        : churches.length
          ? t("reasonSeenBy", { churches: format.list(churches, { type: "conjunction" }) })
          : t("reasonSeenByNone");

    async function save(values: UnavailabilityFormOutput, opened?: Unavailability) {
        const result = opened
            ? await call(updateMyUnavailabilityAction, opened.id, values, opened.updatedAt.toISOString())
            : await call(createMyUnavailabilityAction, values);
        if (!result.ok) return result;
        // The offer says it was saved itself
        if (result.data.length) setOffer(result.data);
        else toast.success(t("saved"));
        return result;
    }

    async function remove(unavailability: Unavailability) {
        const result = await call(deleteMyUnavailabilityAction, unavailability.id, unavailability.updatedAt.toISOString());
        if (result.ok) toast.success(t("deleted"));
        return result;
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t("title")}</CardTitle>
                <CardDescription>{t("description")}</CardDescription>
                <CardAction>
                    <Button onClick={() => setEditing("new")}>
                        <PlusIcon aria-hidden /> {t("add")}
                    </Button>
                </CardAction>
            </CardHeader>
            <CardContent>
                <UnavailabilityList unavailabilities={unavailabilities} ownBadge={t("scopeOwn")} onEdit={setEditing} onDelete={remove} />
            </CardContent>
            <UnavailabilityFormDialog
                open={editing !== null}
                onOpenChange={(open) => !open && setEditing(null)}
                title={initial ? t("editTitle") : t("newTitle")}
                description={initial?.church ? t("churchRecordedNote", { church: initial.church.name }) : undefined}
                reasonAudience={audience}
                initial={initial}
                onSave={save}
            />
            <DeclineOfferDialog assignments={offer} onClose={() => setOffer([])} />
        </Card>
    );
}
