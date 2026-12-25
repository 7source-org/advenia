"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { SettingField, SettingSwitch } from "@/components/setting-field";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { metaSettingsSchema, updateMetaSettingsSchema, type UpdateMetaSettings } from "@/features/whatsapp/schemas";
import { useApiRequest } from "@/hooks/use-api-request";
import { usePageForm } from "@/hooks/use-page-form";
import type { ActionResult } from "@/lib/action";
import { failureOf } from "@/lib/form-refusal";

type Settings = z.infer<typeof metaSettingsSchema>;
const ids = ["businessAccountId", "phoneNumberId"] as const;
const secrets = [
    ["accessToken", "hasAccessToken"],
    ["appSecret", "hasAppSecret"],
    ["verifyToken", "hasVerifyToken"],
] as const;

/** The secrets are never sent back: their fields start empty, which keeps the ones saved. */
const typedFrom = ({ enabled, businessAccountId, phoneNumberId }: Settings) => ({
    enabled,
    businessAccountId: businessAccountId ?? "",
    phoneNumberId: phoneNumberId ?? "",
    accessToken: "",
    appSecret: "",
    verifyToken: "",
});

function typedSchema(
    settings: Settings,
    t: ReturnType<typeof useTranslations<"WhatsApp">>,
    validation: ReturnType<typeof useTranslations<"Validation">>,
) {
    const { shape } = updateMetaSettingsSchema;
    const id = (key: (typeof ids)[number]) =>
        z
            .string()
            .trim()
            .refine((value) => !value || shape[key].safeParse(value).success, t("invalidMetaId"));
    const secret = z
        .string()
        .trim()
        .max(4096, validation("maxLength", { max: 4096 }));
    return z
        .object({
            enabled: z.boolean(),
            businessAccountId: id("businessAccountId"),
            phoneNumberId: id("phoneNumberId"),
            accessToken: secret,
            appSecret: secret,
            verifyToken: secret,
        })
        .check(
            z.superRefine(
                (typed, context) => {
                    if (!typed.enabled) return;
                    const missing = [
                        ...ids.filter((key) => !typed[key]),
                        ...secrets.filter(([key, saved]) => !typed[key] && !settings[saved]).map(([key]) => key),
                    ];
                    for (const key of missing) context.addIssue({ code: "custom", path: [key], message: validation("required") });
                },
                // Told together with the errors of the other fields, which would otherwise come first
                { when: () => true },
            ),
        )
        .transform(({ enabled, ...typed }) => ({
            enabled,
            businessAccountId: typed.businessAccountId || null,
            phoneNumberId: typed.phoneNumberId || null,
            accessToken: typed.accessToken || undefined,
            appSecret: typed.appSecret || undefined,
            verifyToken: typed.verifyToken || undefined,
        }));
}

export function MetaSettingsForm({ initial }: { initial: Settings }) {
    const t = useTranslations("WhatsApp");
    const validation = useTranslations("Validation");
    const request = useApiRequest();
    const router = useRouter();
    const [answer, setAnswer] = useState(initial);
    // What the last save answered, until the page is read again
    const settings = answer.updatedAt > initial.updatedAt ? answer : initial;
    const resolver = useMemo(() => zodResolver(typedSchema(settings, t, validation)), [settings, t, validation]);
    const form = useForm({ resolver, defaultValues: typedFrom(settings) });
    const page = usePageForm(form, { values: typedFrom(settings), version: settings.updatedAt }, { focus: "businessAccountId" });
    const { control } = form;

    // Use the API because the development server logs Server Action arguments.
    async function send(input: UpdateMetaSettings, version: string): Promise<ActionResult<Settings>> {
        const result = await request<unknown>("/api/v1/instance/whatsapp-providers/meta", { method: "PATCH", version, body: input });
        return result.ok ? { ok: true, data: metaSettingsSchema.parse(result.data) } : result;
    }
    async function submit(input: UpdateMetaSettings) {
        const result = await page.save(
            (version) => send(input, version),
            (saved) => ({ values: typedFrom(saved), version: saved.updatedAt }),
        );
        if (!result.ok) return;
        setAnswer(result.data);
        toast.success(t("saved"));
        // Saved credentials also change which templates can be submitted
        router.refresh();
    }

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("meta")}</CardTitle>
                {settings.displayPhoneNumber && (
                    <CardDescription>{t("senderNumber", { number: settings.displayPhoneNumber })}</CardDescription>
                )}
            </CardHeader>
            <CardContent className="space-y-4">
                {settings.incidentAt && (
                    <p role="alert" className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
                        {t("metaIncident")}
                    </p>
                )}
                <form method="post" noValidate onSubmit={form.handleSubmit(submit)}>
                    <FieldGroup>
                        {ids.map((name) => (
                            <SettingField key={name} control={control} name={name} kind="whole" label={t(name)} />
                        ))}
                        {secrets.map(([name, saved]) => (
                            <SettingField
                                key={name}
                                control={control}
                                name={name}
                                kind="secret"
                                label={t(name)}
                                hint={t(settings[saved] ? "secretSaved" : "secretNeeded")}
                            />
                        ))}
                        <Field>
                            <FieldLabel htmlFor="meta-webhook-url">{t("webhookUrl")}</FieldLabel>
                            <Input id="meta-webhook-url" readOnly value={settings.webhookUrl} aria-describedby="meta-webhook-help" />
                            <FieldDescription id="meta-webhook-help">{t("webhookHelp")}</FieldDescription>
                        </Field>
                        <SettingSwitch control={control} name="enabled" label={t("enableMeta")} />
                        <ActionFailure failure={failureOf(form)} current={page.current} />
                        <PendingButton className="self-start" type="submit" pending={form.formState.isSubmitting}>
                            {t("save")}
                        </PendingButton>
                    </FieldGroup>
                </form>
                {page.question}
            </CardContent>
        </Card>
    );
}
