"use client";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { GuardianConfirmation, useGuardianConfirmation } from "@/components/privacy/guardian-confirmation";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import type { WhatsAppDestinations } from "@/features/privacy/schemas";
import { usePageValue } from "@/hooks/use-page-value";
import { useServerAction } from "@/hooks/use-server-action";
import { chooseWhatsAppDestinationsAction } from "./actions";

const choices = ["minor", "guardian"] as const;

type WhatsAppDestinationsFormProps = {
    token: string;
    name: string;
    /** As the page last read them */
    destinations: WhatsAppDestinations;
};

/** The Guardian chooses which numbers get the minor's WhatsApp Notifications, confirming they are the Guardian. */
export function WhatsAppDestinationsForm({ token, name, destinations }: WhatsAppDestinationsFormProps) {
    const t = useTranslations("ConsentManagement");
    const call = useServerAction();
    const [saved, setSaved] = usePageValue(destinations);
    /** Only what was changed here and not saved yet: the rest follows the page */
    const [changed, setChanged] = useState<Partial<WhatsAppDestinations>>({});
    const choice = { ...saved, ...changed };
    const guardian = useGuardianConfirmation(true);
    const [pending, start] = useTransition();
    const choose = (key: keyof WhatsAppDestinations, checked: boolean) =>
        setChanged(({ [key]: _before, ...others }) => (checked === saved[key] ? others : { ...others, [key]: checked }));
    const save = () => {
        if (!guardian.given()) return;
        start(async () => {
            const result = await call(chooseWhatsAppDestinationsAction, token, { ...choice, guardianConfirmed: guardian.confirmed });
            if (!result.ok) return void toastFailure(result);
            setSaved(result.data);
            // What was changed while it was being saved stays
            setChanged((now) => Object.fromEntries(Object.entries(now).filter(([key, value]) => value !== result.data[key as "minor"])));
            toast.success(t("whatsAppSaved"));
        });
    };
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
                            onCheckedChange={(checked) => choose(key, checked === true)}
                        />
                        <FieldLabel id={`whatsapp-${key}-label`} htmlFor={`whatsapp-${key}`}>
                            {t(key === "minor" ? "whatsAppMinor" : "whatsAppGuardian", { name })}
                        </FieldLabel>
                    </Field>
                ))}
                <FieldDescription>{t("whatsAppSameNumber")}</FieldDescription>
                <GuardianConfirmation {...guardian.box} />
                <PendingButton type="submit" className="self-start" pending={pending}>
                    {t("whatsAppSave")}
                </PendingButton>
            </form>
        </section>
    );
}
