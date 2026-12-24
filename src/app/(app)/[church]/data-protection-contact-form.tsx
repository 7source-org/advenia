"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { PhoneInput } from "@/components/phone-input";
import { PendingButton } from "@/components/pending-button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type DataProtectionContact, type DataProtectionContactInput, dataProtectionContactInputSchema } from "@/features/privacy/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { formatPhone } from "@/lib/phone";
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
    /** Rendered beside the submit button (e.g. Cancel in a dialog) */
    secondaryAction?: React.ReactNode;
};

/** The Data protection contact's form: a name (a person or a role), an e-mail and an optional phone. */
export function DataProtectionContactForm({ churchId, country, version, initial, idPrefix, onSaved, secondaryAction }: ContactFormProps) {
    const t = useTranslations("Privacy");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const router = useRouter();
    const schema = useMemo(() => dataProtectionContactInputSchema(tValidation), [tValidation]);
    const form = useForm<DataProtectionContactInput>({
        resolver: zodResolver(schema),
        defaultValues: {
            name: initial?.name ?? "",
            email: initial?.email ?? "",
            phone: initial?.phone ? formatPhone(initial.phone, country) : "",
        },
    });

    async function onSubmit(values: DataProtectionContactInput) {
        const result = await call(updateDataProtectionContactAction, churchId, values, version);
        if (!result.ok) {
            for (const [field, messages] of Object.entries(result.fieldErrors ?? {})) {
                form.setError(field as keyof DataProtectionContactInput, { message: messages?.[0] });
            }
            toastFailure(result);
            return;
        }
        toast.success(t("contactSaved"));
        form.reset(values);
        onSaved?.();
        // A new version of the Church, and the setup card's step done
        router.refresh();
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
            <div className="flex flex-wrap justify-end gap-2">
                {secondaryAction}
                <PendingButton type="submit" pending={form.formState.isSubmitting} pendingLabel={t("contactSaving")}>
                    {t("contactSave")}
                </PendingButton>
            </div>
        </form>
    );
}
