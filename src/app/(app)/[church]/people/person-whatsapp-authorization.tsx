"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { ActionFailure, toastFailure } from "@/components/action-failure";
import { AuthorizationState, showsWhatsAppAuthorization, useDestinationLabel } from "@/components/privacy/whatsapp-authorization-form";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
    type PersonWhatsAppAuthorization,
    type RecordWhatsAppAuthorization,
    recordWhatsAppAuthorizationSchema,
} from "@/features/privacy/schemas";
import { isoDateOf } from "@/features/unavailability/intervals";
import { useServerAction } from "@/hooks/use-server-action";
import type { PersonView } from "./person-view";
import { readPersonWhatsAppAuthorizationAction, recordWhatsAppAuthorizationAction } from "./actions";

/**
 * The Person's WhatsApp authorization for this Church: each number's state and, when Require consent is off, a form to
 * record one the Church obtained outside Advenia (the day and how, kept as proof).
 */
export function PersonWhatsAppAuthorization({ churchId, person }: { churchId: string; person: PersonView }) {
    const t = useTranslations("WhatsAppAuthorization");
    const call = useServerAction();
    const label = useDestinationLabel(person.name, person.minor);
    const [authorization, setAuthorization] = useState<PersonWhatsAppAuthorization | null>(null);
    useEffect(() => {
        let current = true;
        void call(readPersonWhatsAppAuthorizationAction, churchId, person.id).then((result) => {
            if (!current) return;
            if (result.ok) setAuthorization(result.data);
            else toastFailure(result);
        });
        return () => {
            current = false;
        };
    }, [call, churchId, person.id]);
    if (!authorization || !showsWhatsAppAuthorization(authorization)) return null;
    const recordable = authorization.recordable
        ? authorization.destinations.filter((destination) => destination.numberEnding && !destination.authorized)
        : [];
    return (
        <section aria-labelledby="person-whatsapp-authorization" className="flex flex-col items-start gap-3">
            <h3 id="person-whatsapp-authorization" className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {t("title")}
            </h3>
            <ul className="flex flex-col gap-2">
                {authorization.destinations.map((destination) => (
                    <li key={destination.recipient} className="flex flex-wrap items-center gap-2">
                        <span>{label(destination)}</span>
                        <AuthorizationState destination={destination} />
                    </li>
                ))}
            </ul>
            {!authorization.recordable && <p className="text-sm text-muted-foreground">{t("requireConsentOn")}</p>}
            {recordable.map((destination) => (
                <RecordForm
                    key={destination.recipient}
                    churchId={churchId}
                    personId={person.id}
                    recipient={destination.recipient}
                    label={label(destination)}
                    onRecorded={setAuthorization}
                />
            ))}
        </section>
    );
}

function RecordForm({
    churchId,
    personId,
    recipient,
    label,
    onRecorded,
}: {
    churchId: string;
    personId: string;
    recipient: RecordWhatsAppAuthorization["recipient"];
    label: string;
    onRecorded: (authorization: PersonWhatsAppAuthorization) => void;
}) {
    const t = useTranslations("WhatsAppAuthorization");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const form = useForm<RecordWhatsAppAuthorization>({
        resolver: zodResolver(recordWhatsAppAuthorizationSchema(validation)),
        defaultValues: { recipient, authorizedAt: "", source: "" },
    });
    const onSubmit = async (values: RecordWhatsAppAuthorization) => {
        const result = await call(recordWhatsAppAuthorizationAction, churchId, personId, values);
        if (!result.ok) return applyRefusal(form, result);
        onRecorded(result.data);
        toast.success(t("recorded"));
    };
    const id = `whatsapp-authorization-${recipient}`;
    return (
        <form
            method="post"
            onSubmit={form.handleSubmit(onSubmit)}
            className="flex w-full flex-col gap-3 rounded-lg border p-3"
            aria-label={t("recordFor", { label })}>
            <p className="text-sm font-medium">{t("recordFor", { label })}</p>
            <Controller
                name="authorizedAt"
                control={form.control}
                render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                        <FieldLabel htmlFor={`${id}-date`}>{t("authorizedAt")}</FieldLabel>
                        <Input
                            {...field}
                            id={`${id}-date`}
                            type="date"
                            autoComplete="off"
                            // The contract's limit: today, in UTC
                            max={isoDateOf(new Date())}
                            aria-invalid={fieldState.invalid}
                        />
                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    </Field>
                )}
            />
            <Controller
                name="source"
                control={form.control}
                render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                        <FieldLabel htmlFor={`${id}-source`}>{t("source")}</FieldLabel>
                        <Input {...field} id={`${id}-source`} autoComplete="off" maxLength={200} aria-invalid={fieldState.invalid} />
                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    </Field>
                )}
            />
            <ActionFailure failure={failureOf(form)} />
            <Button type="submit" className="self-start" disabled={form.formState.isSubmitting}>
                {t("record")}
            </Button>
        </form>
    );
}
