"use client";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import type { WhatsAppDestinations } from "@/features/privacy/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { chooseWhatsAppDestinationsAction } from "./actions";

const choices = ["minor", "guardian"] as const;

/** The Guardian chooses which numbers get the minor's WhatsApp Notifications, confirming they are the Guardian. */
export function WhatsAppDestinationsForm({ token, name, initial }: { token: string; name: string; initial: WhatsAppDestinations }) {
    const t = useTranslations("ConsentManagement");
    const consent = useTranslations("Consent");
    const call = useServerAction();
    const [choice, setChoice] = useState(initial);
    const [guardianConfirmed, setGuardianConfirmed] = useState(false);
    const [pending, start] = useTransition();
    const save = () =>
        start(async () => {
            const result = await call(chooseWhatsAppDestinationsAction, token, { ...choice, guardianConfirmed });
            if (!result.ok) return void toastFailure(result);
            setChoice(result.data);
            toast.success(t("whatsAppSaved"));
        });
    return (
        <section aria-labelledby="whatsapp-destinations" className="space-y-3">
            <h2 id="whatsapp-destinations" className="text-lg font-semibold">
                {t("whatsAppTitle")}
            </h2>
            <p className="text-sm text-muted-foreground">{t("whatsAppDescription", { name })}</p>
            <form
                method="post"
                className="flex flex-col gap-3"
                onSubmit={(event) => {
                    event.preventDefault();
                    save();
                }}>
                {choices.map((key) => (
                    <Field key={key} orientation="horizontal">
                        <Checkbox
                            id={`whatsapp-${key}`}
                            aria-labelledby={`whatsapp-${key}-label`}
                            checked={choice[key]}
                            onCheckedChange={(checked) => setChoice((current) => ({ ...current, [key]: checked === true }))}
                        />
                        <FieldLabel id={`whatsapp-${key}-label`} htmlFor={`whatsapp-${key}`}>
                            {t(key === "minor" ? "whatsAppMinor" : "whatsAppGuardian", { name })}
                        </FieldLabel>
                    </Field>
                ))}
                <FieldDescription>{t("whatsAppSameNumber")}</FieldDescription>
                <Field orientation="horizontal">
                    <Checkbox
                        id="whatsapp-guardian-confirmation"
                        aria-labelledby="whatsapp-guardian-confirmation-label"
                        checked={guardianConfirmed}
                        onCheckedChange={(checked) => setGuardianConfirmed(checked === true)}
                    />
                    <FieldLabel id="whatsapp-guardian-confirmation-label" htmlFor="whatsapp-guardian-confirmation">
                        {consent("guardianConfirmation")}
                    </FieldLabel>
                </Field>
                <PendingButton type="submit" className="self-start" pending={pending} disabled={!guardianConfirmed}>
                    {t("whatsAppSave")}
                </PendingButton>
            </form>
        </section>
    );
}
