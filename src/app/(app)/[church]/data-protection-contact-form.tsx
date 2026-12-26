"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PhoneInput } from "@/components/phone-input";
import { PendingButton } from "@/components/pending-button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type DataProtectionContact, type DataProtectionContactInput, dataProtectionContactInputSchema } from "@/features/privacy/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { useServerAction } from "@/hooks/use-server-action";
import { formatPhone } from "@/lib/phone";
import { failureOf } from "@/lib/form-refusal";
import { updateDataProtectionContactAction } from "./settings/actions";

export type ContactFormProps = {
    churchId: string;
    /** The Church's country: a phone typed national is one of it */
    country: string;
    /** updatedAt (ISO) of the Church when the page loaded */
    version: string;
    /** What the form starts with: the contact saved, or (setting it up) the administrator's own name and e-mail */
    initial: DataProtectionContact | null;
    idPrefix: string;
    onSaved?: () => void;
    /** Rendered beside the submit button, given the form's state: Cancel in a dialog, which is told of it there */
    secondaryAction?: (state: { dirty: boolean; saving: boolean }) => React.ReactNode;
    /** True when `initial` is a suggestion not yet saved on the server (setup dialog) */
    prefilled?: boolean;
};

const valuesOf = (contact: DataProtectionContact | null, country: string): DataProtectionContactInput => ({
    name: contact?.name ?? "",
    email: contact?.email ?? "",
    phone: contact?.phone ? formatPhone(contact.phone, country) : "",
});

/** The Data protection contact's form: a name (a person or a role), an e-mail and an optional phone. */
export function DataProtectionContactForm({
    churchId,
    country,
    version,
    initial,
    idPrefix,
    onSaved,
    secondaryAction,
    prefilled = false,
}: ContactFormProps) {
    const t = useTranslations("Privacy");
    const common = useTranslations("Common");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const schema = useMemo(() => dataProtectionContactInputSchema(tValidation), [tValidation]);
    const form = useForm<DataProtectionContactInput>({
        resolver: zodResolver(schema),
        defaultValues: valuesOf(initial, country),
    });
    const page = usePageForm(form, { id: churchId, values: valuesOf(initial, country), version }, { focus: "name" });

    async function onSubmit(values: DataProtectionContactInput) {
        if (!prefilled && initial !== null && !form.formState.isDirty) {
            toast.success(common("unchanged"));
            return;
        }
        const result = await page.save(
            (version) => call(updateDataProtectionContactAction, churchId, values, version),
            ({ contact, version }) => ({ values: valuesOf(contact, country), version }),
        );
        if (!result.ok) return;
        toast.success(t("contactSaved"));
        onSaved?.();
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="flex flex-col gap-6">
            <FieldGroup>
                <Controller
                    name="name"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor={`${idPrefix}-name`}>{t("contactName")}</FieldLabel>
                            <Input
                                {...field}
                                id={`${idPrefix}-name`}
                                autoComplete="off"
                                aria-invalid={fieldState.invalid}
                                aria-describedby={`${idPrefix}-name-hint`}
                            />
                            <FieldDescription id={`${idPrefix}-name-hint`}>{t("contactNameHint")}</FieldDescription>
                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </Field>
                    )}
                />
                <Controller
                    name="email"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor={`${idPrefix}-email`}>{t("contactEmail")}</FieldLabel>
                            <Input
                                {...field}
                                id={`${idPrefix}-email`}
                                type="email"
                                autoComplete="off"
                                spellCheck={false}
                                aria-invalid={fieldState.invalid}
                            />
                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </Field>
                    )}
                />
                <Controller
                    name="phone"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor={`${idPrefix}-phone`}>{t("contactPhone")}</FieldLabel>
                            <PhoneInput
                                id={`${idPrefix}-phone`}
                                ref={field.ref}
                                country={country}
                                value={field.value ?? ""}
                                onChange={field.onChange}
                                onBlur={field.onBlur}
                                autoComplete="off"
                                aria-invalid={fieldState.invalid}
                            />
                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </Field>
                    )}
                />
            </FieldGroup>
            <ActionFailure failure={failureOf(form)} current={page.current} />
            <div className="flex flex-wrap justify-end gap-2">
                {secondaryAction?.({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting })}
                <PendingButton type="submit" pending={form.formState.isSubmitting} pendingLabel={t("contactSaving")}>
                    {t("contactSave")}
                </PendingButton>
            </div>
            {page.question}
        </form>
    );
}
