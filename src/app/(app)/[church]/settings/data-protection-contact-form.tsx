"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { PhoneInput } from "@/components/phone-input";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type DataProtectionContact, type DataProtectionContactInput, dataProtectionContactInputSchema } from "@/features/privacy/schemas";
import { formatPhone } from "@/lib/phone";
import { updateDataProtectionContactAction } from "./actions";

type ContactFormProps = {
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
        const result = await updateDataProtectionContactAction(churchId, values, version);
        if (!result.ok) {
            for (const [field, messages] of Object.entries(result.fieldErrors ?? {})) {
                form.setError(field as keyof DataProtectionContactInput, { message: messages?.[0] });
            }
            toast.error(result.error);
            return;
        }
        toast.success(t("contactSaved"));
        form.reset(values);
        onSaved?.();
        // A new version of the Church, and the setup card's step done
        router.refresh();
    }

    return (
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="flex flex-col gap-6">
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
                            <Input {...field} id={`${idPrefix}-email`} type="email" autoComplete="off" aria-invalid={fieldState.invalid} />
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
                <Button type="submit" disabled={form.formState.isSubmitting}>
                    {form.formState.isSubmitting ? t("contactSaving") : t("contactSave")}
                </Button>
            </div>
        </form>
    );
}

type ContactCardProps = Omit<ContactFormProps, "initial" | "idPrefix" | "onSaved" | "secondaryAction"> & {
    contact: DataProtectionContact | null;
    /** false: shown read-only (an Instance administrator who isn't one of the Church's administrators) */
    canEdit: boolean;
};

/** The Church settings' Privacy section: the Data protection contact. */
export function ChurchPrivacySettings({ contact, canEdit, ...props }: ContactCardProps) {
    const t = useTranslations("Privacy");

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("settingsTitle")}</CardTitle>
                <CardDescription>{t("settingsDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
                <div className="flex flex-col gap-1">
                    <p className="font-medium">{t("contactTitle")}</p>
                    <p className="text-muted-foreground text-sm">{t("contactDescription")}</p>
                </div>
                {canEdit ? (
                    <DataProtectionContactForm {...props} initial={contact} idPrefix="privacy-contact" />
                ) : (
                    <ContactSummary contact={contact} country={props.country} />
                )}
            </CardContent>
        </Card>
    );
}

function ContactSummary({ contact, country }: { contact: DataProtectionContact | null; country: string }) {
    const t = useTranslations("Privacy");
    if (!contact) return <p className="text-muted-foreground text-sm">{t("contactNotSet")}</p>;
    const rows = [
        [t("contactName"), contact.name],
        [t("contactEmail"), contact.email],
        ...(contact.phone ? [[t("contactPhone"), formatPhone(contact.phone, country)]] : []),
    ];
    return (
        <dl className="grid gap-4 sm:grid-cols-[auto_1fr] sm:gap-x-6">
            {rows.map(([term, value]) => (
                <div key={term} className="contents">
                    <dt className="text-muted-foreground text-sm">{term}</dt>
                    <dd className="text-sm font-medium break-all">{value}</dd>
                </div>
            ))}
        </dl>
    );
}
