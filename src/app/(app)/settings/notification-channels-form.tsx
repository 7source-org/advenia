"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import type { ChannelPreferences } from "@/features/preferences/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { savePreferencesAction } from "./actions";

export function NotificationChannelsForm({ preferences }: { preferences: ChannelPreferences }) {
    const t = useTranslations("WhatsApp");
    const call = useServerAction();
    const [saved, setSaved] = useState(preferences);
    const [values, setValues] = useState(preferences);
    const [pending, startTransition] = useTransition();
    const changed = values.receiveEmail !== saved.receiveEmail || values.receiveWhatsApp !== saved.receiveWhatsApp;

    function save() {
        startTransition(async () => {
            const result = await call(savePreferencesAction, {
                ...(values.receiveEmail !== saved.receiveEmail && { receiveEmail: values.receiveEmail }),
                ...(values.receiveWhatsApp !== saved.receiveWhatsApp && { receiveWhatsApp: values.receiveWhatsApp }),
            });
            if (!result.ok) {
                toastFailure(result);
                return;
            }
            const { receiveEmail = values.receiveEmail, receiveWhatsApp = values.receiveWhatsApp } = result.data;
            setSaved({ receiveEmail, receiveWhatsApp });
            setValues({ receiveEmail, receiveWhatsApp });
            toast.success(t("channelsSaved"));
        });
    }

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("channels")}</CardTitle>
            </CardHeader>
            <CardContent>
                <FieldGroup>
                    {(["receiveEmail", "receiveWhatsApp"] as const).map((channel) => (
                        <Field key={channel} orientation="horizontal">
                            <Checkbox
                                id={channel}
                                aria-labelledby={channel + "-label"}
                                checked={values[channel]}
                                disabled={pending}
                                onCheckedChange={(checked) => setValues((current) => ({ ...current, [channel]: checked === true }))}
                            />
                            <FieldLabel id={channel + "-label"} htmlFor={channel}>
                                {t(channel)}
                            </FieldLabel>
                        </Field>
                    ))}
                    <Field orientation="horizontal">
                        <Button disabled={!changed || pending} onClick={save}>
                            {t("save")}
                        </Button>
                    </Field>
                </FieldGroup>
            </CardContent>
        </Card>
    );
}
