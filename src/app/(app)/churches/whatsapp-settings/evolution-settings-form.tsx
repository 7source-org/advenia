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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { evolutionSettingsSchema, updateEvolutionSettingsSchema, type UpdateEvolutionSettings } from "@/features/whatsapp/schemas";
import { useApiRequest } from "@/hooks/use-api-request";
import { usePageForm } from "@/hooks/use-page-form";
import type { ActionResult } from "@/lib/action";
import { failureOf } from "@/lib/form-refusal";

type Settings = z.infer<typeof evolutionSettingsSchema>;

/** The key is never sent back: its field starts empty, which keeps the one saved. */
const typedFrom = ({ enabled, serverUrl }: Settings) => ({ enabled, serverUrl: serverUrl ?? "", apiKey: "" });
const address = (typed: string) => typed.trim().replace(/\/+$/, "");

function typedSchema(
    settings: Settings,
    t: ReturnType<typeof useTranslations<"WhatsApp">>,
    validation: ReturnType<typeof useTranslations<"Validation">>,
) {
    const { serverUrl } = updateEvolutionSettingsSchema.shape;
    // The server forgets the key when the address changes: it belongs to the other one
    const needsKey = (url: string) => !settings.hasApiKey || address(url) !== (settings.serverUrl ?? "");
    /** Told together with the errors of the other fields, which would otherwise come first */
    const when = () => true;
    return z
        .object({
            enabled: z.boolean(),
            serverUrl: z.string().refine((url) => !url.trim() || serverUrl.safeParse(url).success, t("invalidUrl")),
            apiKey: z
                .string()
                .trim()
                .max(4096, validation("maxLength", { max: 4096 })),
        })
        .refine(({ enabled, serverUrl }) => !enabled || serverUrl.trim(), { path: ["serverUrl"], when, error: validation("required") })
        .refine(({ enabled, serverUrl, apiKey }) => !enabled || apiKey || !needsKey(serverUrl), {
            path: ["apiKey"],
            when,
            error: settings.hasApiKey ? t("keyNeeded") : validation("required"),
        })
        .transform(({ enabled, serverUrl, apiKey }) => ({ enabled, serverUrl: serverUrl.trim() || null, apiKey: apiKey || undefined }));
}

export function EvolutionSettingsForm({ initial }: { initial: Settings }) {
    const t = useTranslations("WhatsApp");
    const validation = useTranslations("Validation");
    const request = useApiRequest();
    const router = useRouter();
    const [answer, setAnswer] = useState(initial);
    // What the last save answered, until the page is read again
    const settings = answer.updatedAt > initial.updatedAt ? answer : initial;
    const resolver = useMemo(() => zodResolver(typedSchema(settings, t, validation)), [settings, t, validation]);
    const form = useForm({ resolver, defaultValues: typedFrom(settings) });
    const page = usePageForm(form, { values: typedFrom(settings), version: settings.updatedAt }, { focus: "serverUrl" });
    const { control } = form;

    // Use the API because the development server logs Server Action arguments.
    async function send(input: UpdateEvolutionSettings, version: string): Promise<ActionResult<Settings>> {
        const result = await request<unknown>("/api/v1/instance/whatsapp-providers/evolution", { method: "PATCH", version, body: input });
        return result.ok ? { ok: true, data: evolutionSettingsSchema.parse(result.data) } : result;
    }
    async function submit(input: UpdateEvolutionSettings) {
        const result = await page.save(
            (version) => send(input, version),
            (saved) => ({ values: typedFrom(saved), version: saved.updatedAt }),
        );
        if (!result.ok) return;
        setAnswer(result.data);
        toast.success(t("saved"));
        router.refresh();
    }

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("evolution")}</CardTitle>
            </CardHeader>
            <CardContent>
                <form method="post" noValidate onSubmit={form.handleSubmit(submit)}>
                    <FieldGroup>
                        <SettingField control={control} name="serverUrl" kind="url" label={t("serverUrl")} />
                        <SettingField
                            control={control}
                            name="apiKey"
                            kind="secret"
                            label={t("apiKey")}
                            hint={t(settings.hasApiKey ? "keySaved" : "keyNeeded")}
                        />
                        <SettingSwitch control={control} name="enabled" label={t("enableEvolution")} />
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
