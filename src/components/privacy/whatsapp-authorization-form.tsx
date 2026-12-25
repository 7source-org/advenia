"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { GuardianConfirmation, useGuardianConfirmation } from "@/components/privacy/guardian-confirmation";
import { Badge } from "@/components/ui/badge";
import type { AuthorizeWhatsApp, WhatsAppAuthorization } from "@/features/privacy/schemas";
import { usePageValue } from "@/hooks/use-page-value";
import type { ActionResult } from "@/lib/action";

type Destination = WhatsAppAuthorization["destinations"][number];

/** Whether the section has anything to say: the Church uses Meta, or a number was authorized before. */
export const showsWhatsAppAuthorization = (authorization: WhatsAppAuthorization) =>
    authorization.required || authorization.destinations.some(({ authorized }) => authorized);

/** One line per number the Link may authorize, with its state; the label names whose number it is. */
export function useDestinationLabel(name: string, minor: boolean) {
    const t = useTranslations("WhatsAppAuthorization");
    return ({ recipient, numberEnding }: Destination) => {
        if (!numberEnding) return t(recipient === "guardian" ? "guardianNoNumber" : minor ? "minorNoNumber" : "ownNoNumber", { name });
        if (recipient === "guardian") return t("guardian", { ending: numberEnding });
        return minor ? t("minor", { name, ending: numberEnding }) : t("own", { ending: numberEnding });
    };
}

export function AuthorizationState({ destination }: { destination: Destination }) {
    const t = useTranslations("WhatsAppAuthorization");
    const format = useFormatter();
    if (!destination.authorized || !destination.authorizedAt) return <Badge variant="outline">{t("notAuthorized")}</Badge>;
    // A recorded authorization carries the day the administrator entered (stored at UTC midnight); one given through
    // Advenia is an instant, shown in the reader's time zone
    const recorded = destination.grantedBy === "administrator";
    const date = format.dateTime(new Date(destination.authorizedAt), "text", recorded ? { timeZone: "UTC" } : {});
    return <Badge>{t(recorded ? "recordedOn" : "authorizedOn", { date })}</Badge>;
}

/**
 * The separate WhatsApp authorization on a Consent or Church page: the Person (or a minor's Guardian, who confirms each
 * time) allows or withdraws each current number for this Church.
 */
export function WhatsAppAuthorizationForm({
    church,
    name,
    minor,
    authorization: fromPage,
    save,
}: {
    church: string;
    name: string;
    minor: boolean;
    authorization: WhatsAppAuthorization;
    save: (input: AuthorizeWhatsApp) => Promise<ActionResult<WhatsAppAuthorization>>;
}) {
    const t = useTranslations("WhatsAppAuthorization");
    const label = useDestinationLabel(name, minor);
    const [authorization, setAuthorization] = usePageValue(fromPage);
    const guardian = useGuardianConfirmation(minor);
    const [pending, start] = useTransition();
    /** Whose button was pressed last */
    const [changing, setChanging] = useState<Destination["recipient"]>();
    const change = (destination: Destination) => {
        if (!guardian.given()) return;
        setChanging(destination.recipient);
        start(async () => {
            const authorized = !destination.authorized;
            const result = await save({
                recipient: destination.recipient,
                authorized,
                ...(minor && { guardianConfirmed: guardian.confirmed }),
            });
            if (!result.ok) return void toastFailure(result);
            setAuthorization(result.data);
            toast.success(t(authorized ? "authorized" : "withdrawn"));
        });
    };
    return (
        <section aria-labelledby="whatsapp-authorization" className="space-y-3">
            <h2 id="whatsapp-authorization" className="text-lg font-semibold">
                {t("title")}
            </h2>
            <p className="text-sm text-muted-foreground">{t(authorization.required ? "description" : "descriptionInactive", { church })}</p>
            {minor && <GuardianConfirmation {...guardian.box} />}
            <ul className="flex flex-col gap-3">
                {authorization.destinations.map((destination) => (
                    <li key={destination.recipient} className="flex flex-wrap items-center gap-3">
                        <span>{label(destination)}</span>
                        <AuthorizationState destination={destination} />
                        {destination.numberEnding && (
                            <PendingButton
                                size="sm"
                                variant="outline"
                                pending={pending && changing === destination.recipient}
                                disabled={pending}
                                onClick={() => change(destination)}>
                                {t(destination.authorized ? "withdraw" : "authorize")}
                                <span className="sr-only"> {label(destination)}</span>
                            </PendingButton>
                        )}
                    </li>
                ))}
            </ul>
        </section>
    );
}
