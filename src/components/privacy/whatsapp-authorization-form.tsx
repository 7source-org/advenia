"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import type { AuthorizeWhatsApp, WhatsAppAuthorization } from "@/features/privacy/schemas";
import { useServerAction } from "@/hooks/use-server-action";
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
    const date = format.dateTime(new Date(destination.authorizedAt), { dateStyle: "long", ...(recorded && { timeZone: "UTC" }) });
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
    initial,
    save,
}: {
    church: string;
    name: string;
    minor: boolean;
    initial: WhatsAppAuthorization;
    save: (input: AuthorizeWhatsApp) => Promise<ActionResult<WhatsAppAuthorization>>;
}) {
    const t = useTranslations("WhatsAppAuthorization");
    const consent = useTranslations("Consent");
    const label = useDestinationLabel(name, minor);
    const call = useServerAction();
    const [authorization, setAuthorization] = useState(initial);
    const [guardianConfirmed, setGuardianConfirmed] = useState(false);
    const [pending, start] = useTransition();
    const change = (destination: Destination) =>
        start(async () => {
            const authorized = !destination.authorized;
            const result = await call(save, { recipient: destination.recipient, authorized, ...(minor && { guardianConfirmed }) });
            if (!result.ok) return void toastFailure(result);
            setAuthorization(result.data);
            toast.success(t(authorized ? "authorized" : "withdrawn"));
        });
    return (
        <section aria-labelledby="whatsapp-authorization" className="space-y-3">
            <h2 id="whatsapp-authorization" className="text-lg font-semibold">
                {t("title")}
            </h2>
            <p className="text-sm text-muted-foreground">{t(authorization.required ? "description" : "descriptionInactive", { church })}</p>
            <ul className="flex flex-col gap-3">
                {authorization.destinations.map((destination) => (
                    <li key={destination.recipient} className="flex flex-wrap items-center gap-3">
                        <span>{label(destination)}</span>
                        <AuthorizationState destination={destination} />
                        {destination.numberEnding && (
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={pending || (minor && !guardianConfirmed)}
                                onClick={() => change(destination)}>
                                {t(destination.authorized ? "withdraw" : "authorize")}
                                <span className="sr-only"> {label(destination)}</span>
                            </Button>
                        )}
                    </li>
                ))}
            </ul>
            {minor && (
                <Field orientation="horizontal">
                    <Checkbox
                        id="whatsapp-authorization-guardian"
                        aria-labelledby="whatsapp-authorization-guardian-label"
                        checked={guardianConfirmed}
                        onCheckedChange={(checked) => setGuardianConfirmed(checked === true)}
                    />
                    <FieldLabel id="whatsapp-authorization-guardian-label" htmlFor="whatsapp-authorization-guardian">
                        {consent("guardianConfirmation")}
                    </FieldLabel>
                </Field>
            )}
        </section>
    );
}
