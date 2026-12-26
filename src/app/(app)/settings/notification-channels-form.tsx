"use client";

import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import type { ChannelPreferences } from "@/features/preferences/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { useServerAction } from "@/hooks/use-server-action";
import { failureOf } from "@/lib/form-refusal";
import { savePreferencesAction } from "./actions";

export function NotificationChannelsForm({ preferences }: { preferences: ChannelPreferences }) {
    const t = useTranslations("WhatsApp");
    const common = useTranslations("Common");
    const call = useServerAction();
    const form = useForm<ChannelPreferences>({ defaultValues: preferences });
    const page = usePageForm(form, { values: preferences, version: undefined }, { focus: "receiveEmail" });
    const { isDirty, isSubmitting, dirtyFields } = form.formState;

    async function save(values: ChannelPreferences) {
        if (!isDirty) {
            toast.success(common("unchanged"));
            return;
        }
        const result = await page.save(
            // Only what was changed here: the other channel may have been changed on another device
            () =>
                call(savePreferencesAction, {
                    ...(dirtyFields.receiveEmail && { receiveEmail: values.receiveEmail }),
                    ...(dirtyFields.receiveWhatsApp && { receiveWhatsApp: values.receiveWhatsApp }),
                }),
            ({ receiveEmail = values.receiveEmail, receiveWhatsApp = values.receiveWhatsApp }) => ({
                values: { receiveEmail, receiveWhatsApp },
                version: undefined,
            }),
        );
        if (result.ok) toast.success(t("channelsSaved"));
    }

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("channels")}</CardTitle>
            </CardHeader>
            <CardContent>
                <form method="post" onSubmit={form.handleSubmit(save)} noValidate>
                    <FieldGroup>
                        {(["receiveEmail", "receiveWhatsApp"] as const).map((channel) => (
                            <Controller
                                key={channel}
                                name={channel}
                                control={form.control}
                                render={({ field }) => (
                                    <Field orientation="horizontal">
                                        <Checkbox
                                            ref={field.ref}
                                            id={channel}
                                            aria-labelledby={channel + "-label"}
                                            checked={field.value}
                                            onCheckedChange={(checked) => field.onChange(checked === true)}
                                        />
                                        <FieldLabel id={channel + "-label"} htmlFor={channel}>
                                            {t(channel)}
                                        </FieldLabel>
                                    </Field>
                                )}
                            />
                        ))}
                        <ActionFailure failure={failureOf(form)} />
                        <Field orientation="horizontal">
                            <PendingButton type="submit" pending={isSubmitting} pendingLabel={common("saving")}>
                                {t("save")}
                            </PendingButton>
                        </Field>
                    </FieldGroup>
                </form>
                {page.question}
            </CardContent>
        </Card>
    );
}
