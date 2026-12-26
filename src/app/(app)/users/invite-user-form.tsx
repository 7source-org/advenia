"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type InviteUserInput, inviteUserSchema } from "@/features/users/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { ROLES } from "@/lib/auth/permissions";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { inviteUserAction } from "./actions";

export function InviteUserForm() {
    const t = useTranslations("Users");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const schema = useMemo(() => inviteUserSchema(tValidation), [tValidation]);
    const form = useForm<InviteUserInput>({
        resolver: zodResolver(schema),
        defaultValues: { name: "", email: "", role: "user" },
    });
    const { close } = useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });
    const roleItems = { user: t("roleUser"), admin: t("roleAdmin") };

    async function onSubmit(values: InviteUserInput) {
        const result = await call(inviteUserAction, values);
        if (!result.ok) return applyRefusal(form, result, { EMAIL_TAKEN: "email" });
        toast.success(t("invited", { email: values.email }));
        close();
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
            <FieldGroup>
                <Controller
                    name="name"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor="invite-name">{t("name")}</FieldLabel>
                            <Input {...field} id="invite-name" autoComplete="off" aria-invalid={fieldState.invalid} />
                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </Field>
                    )}
                />
                <Controller
                    name="email"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor="invite-email">{t("email")}</FieldLabel>
                            <Input
                                {...field}
                                id="invite-email"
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
                    name="role"
                    control={form.control}
                    render={({ field }) => (
                        <Field>
                            <FieldLabel htmlFor="invite-role">{t("role")}</FieldLabel>
                            <Select items={roleItems} value={field.value} onValueChange={field.onChange}>
                                <SelectTrigger id="invite-role" className="w-full">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {ROLES.map((role) => (
                                        <SelectItem key={role} value={role}>
                                            {roleItems[role]}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </Field>
                    )}
                />
            </FieldGroup>
            <FormDialogFooter submitLabel={t("sendInvite")} pendingLabel={t("inviting")} failure={failureOf(form)} />
        </form>
    );
}
