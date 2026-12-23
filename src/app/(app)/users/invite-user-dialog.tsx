"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { UserPlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type InviteUserInput, inviteUserSchema } from "@/features/users/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { ROLES } from "@/lib/auth/permissions";
import { inviteUserAction } from "./actions";

export function InviteUserDialog() {
    const t = useTranslations("Users");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const [open, setOpen] = useState(false);
    const schema = useMemo(() => inviteUserSchema(tValidation), [tValidation]);
    const form = useForm<InviteUserInput>({
        resolver: zodResolver(schema),
        defaultValues: { name: "", email: "", role: "user" },
    });
    const roleItems = { user: t("roleUser"), admin: t("roleAdmin") };

    async function onSubmit(values: InviteUserInput) {
        const result = await call(inviteUserAction, values);
        if (!result.ok) {
            for (const [field, messages] of Object.entries(result.fieldErrors ?? {})) {
                form.setError(field as keyof InviteUserInput, { message: messages?.[0] });
            }
            toastFailure(result);
            return;
        }
        toast.success(t("invited", { email: values.email }));
        setOpen(false);
        form.reset();
    }

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger render={<Button />}>
                <UserPlusIcon /> {t("invite")}
            </DialogTrigger>
            <DialogContent>
                <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t("invite")}</DialogTitle>
                        <DialogDescription>{t("inviteDescription")}</DialogDescription>
                    </DialogHeader>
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
                                    <Input {...field} id="invite-email" type="email" autoComplete="off" aria-invalid={fieldState.invalid} />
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
                    <DialogFooter>
                        <Button type="submit" disabled={form.formState.isSubmitting}>
                            {form.formState.isSubmitting ? t("inviting") : t("sendInvite")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
