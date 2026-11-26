"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { UserPlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type InviteToChurchInput, inviteToChurchSchema } from "@/features/churches/schemas";
import { inviteToChurchAction } from "./actions";

export function InviteToChurchDialog({ churchId }: { churchId: string }) {
    const t = useTranslations("ChurchLogins");
    const tValidation = useTranslations("Validation");
    const [open, setOpen] = useState(false);
    const schema = useMemo(() => inviteToChurchSchema(tValidation), [tValidation]);
    const form = useForm<InviteToChurchInput>({ resolver: zodResolver(schema), defaultValues: { email: "", name: "" } });

    async function onSubmit(values: InviteToChurchInput) {
        const result = await inviteToChurchAction(churchId, values);
        if (!result.ok) {
            for (const [field, messages] of Object.entries(result.fieldErrors ?? {})) {
                form.setError(field as keyof InviteToChurchInput, { message: messages?.[0] });
            }
            toast.error(result.error);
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
                <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t("invite")}</DialogTitle>
                        <DialogDescription>{t("inviteDescription")}</DialogDescription>
                    </DialogHeader>
                    <FieldGroup>
                        <Controller
                            name="email"
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor="church-invite-email">{t("email")}</FieldLabel>
                                    <Input
                                        {...field}
                                        id="church-invite-email"
                                        type="email"
                                        autoComplete="off"
                                        aria-invalid={fieldState.invalid}
                                    />
                                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                </Field>
                            )}
                        />
                        <Controller
                            name="name"
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor="church-invite-name">{t("name")}</FieldLabel>
                                    <Input {...field} id="church-invite-name" autoComplete="off" aria-invalid={fieldState.invalid} />
                                    <FieldDescription>{t("nameHint")}</FieldDescription>
                                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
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
