"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PendingButton } from "@/components/pending-button";
import { TypedConfirmDialog } from "@/components/typed-confirm-dialog";
import { Button } from "@/components/ui/button";
import type { PersonWhatsAppAuthorization as WhatsAppAuthorization } from "@/features/privacy/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { removePersonAction } from "./actions";
import { PersonConsent } from "./person-consent";
import { PersonExport } from "./person-export";
import { PersonWhatsAppAuthorization } from "./person-whatsapp-authorization";
import { usePersonAddress } from "./use-person-address";
import { type StandingProps, useStanding } from "./use-standing";

/**
 * The Privacy tab of who manages the Church's people: consent, WhatsApp and the export; deactivate or reactivate the
 * Person, told it is reversible, and since when inactive; below, remove their data for good, offering deactivating instead.
 */
export function PrivacyTab({ authorization, ...props }: StandingProps & { authorization: WhatsAppAuthorization }) {
    const t = useTranslations("People");
    const format = useFormatter();
    const { person } = props;
    const { pending, run, startTransition } = useStanding(props);
    const [confirming, setConfirming] = useState(false);

    return (
        <section className="flex max-w-prose flex-col items-start gap-3">
            {person.removalDate && <p>{t("willBeRemoved", { date: format.dateTime(new Date(person.removalDate), "text") })}</p>}
            <PersonConsent {...props} />
            <PersonWhatsAppAuthorization {...props} authorization={authorization} />
            <PersonExport churchId={props.churchId} personId={person.id} />
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("standing")}</h3>
            {person.active ? (
                <>
                    <p className="text-muted-foreground">{t("deactivateExplanation")}</p>
                    <Button variant="destructive" onClick={() => setConfirming(true)}>
                        {t("deactivate")}
                    </Button>
                    <ConfirmDialog
                        open={confirming}
                        onOpenChange={setConfirming}
                        title={t("deactivateTitle", { name: person.name })}
                        description={t("deactivateExplanation")}
                        confirmLabel={t("deactivate")}
                        destructive
                        onConfirm={() => run({ active: false }, t("deactivated", { name: person.name }))}
                    />
                </>
            ) : (
                <>
                    {person.deactivatedAt && <p>{t("inactiveSince", { date: format.dateTime(new Date(person.deactivatedAt), "text") })}</p>}
                    <p className="text-muted-foreground">{t("reactivateExplanation")}</p>
                    <PendingButton
                        pending={pending}
                        onClick={() =>
                            startTransition(async () => {
                                const result = await run({ active: true }, t("reactivated", { name: person.name }));
                                if (!result.ok) toastFailure(result);
                            })
                        }>
                        {t("reactivate")}
                    </PendingButton>
                </>
            )}
            <RemoveData {...props} onDeactivateInstead={() => setConfirming(true)} />
        </section>
    );
}

/**
 * Removing the Person's data from the Church for good, active or not: a dialog says what goes and what stays, asks for
 * their name typed and offers deactivating instead while they are active. Once removed, back to the list.
 */
function RemoveData({ churchId, person, onDeactivateInstead }: StandingProps & { onDeactivateInstead: () => void }) {
    const t = useTranslations("People");
    const call = useServerAction();
    const { leave } = usePersonAddress();
    const [open, setOpen] = useState(false);

    const remove = async (confirmation: string) => {
        const result = await call(removePersonAction, churchId, person.id, { confirmation });
        if (!result.ok) return result;
        toast.success(t("dataRemoved", { name: person.name }));
        leave();
        return result;
    };

    return (
        <div className="mt-4 flex flex-col items-start gap-3 border-t pt-4">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("removeDataHeading")}</h3>
            <p className="text-muted-foreground">{t("removeDataExplanation")}</p>
            <Button variant="outline" className="text-destructive" onClick={() => setOpen(true)}>
                {t("removeData")}
            </Button>
            <TypedConfirmDialog
                open={open}
                onOpenChange={setOpen}
                title={t("removeDataTitle", { name: person.name })}
                description={t("removeDataDescription")}
                expected={person.name}
                label={t("removeDataConfirmLabel")}
                hint={t("removeDataConfirmHint", { name: person.name })}
                confirmLabel={t("removeDataConfirm")}
                pendingLabel={t("removing")}
                alternative={person.active ? { label: t("deactivateInstead"), onSelect: onDeactivateInstead } : undefined}
                onConfirm={remove}>
                <p>
                    <strong>{t("removeDataGoesLabel")}</strong> {t("removeDataGoes")}{" "}
                    {person.hasLogin ? t("removeDataGoesWithLogin") : t("removeDataGoesWithoutLogin")}
                </p>
                <p>
                    <strong>{t("removeDataStaysLabel")}</strong> {t("removeDataStays")}
                </p>
                <p className="text-muted-foreground">{t("removeDataIntegrations")}</p>
                {person.active && <p className="text-muted-foreground">{t("removeDataAlternative")}</p>}
            </TypedConfirmDialog>
        </div>
    );
}
