"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { churchWhatsAppSettingsSchema, whatsAppProviderSchema } from "@/features/whatsapp/schemas";
import type { z } from "zod";
import { toastFailure } from "@/components/action-failure";
import { useServerAction } from "@/hooks/use-server-action";
import { beginEvolutionPairing, readChurchWhatsAppSettings, saveChurchWhatsAppSettings } from "./whatsapp-actions";

type Settings = z.infer<typeof churchWhatsAppSettingsSchema>;
type Provider = z.infer<typeof whatsAppProviderSchema>;

export function ChurchWhatsAppSettings({ churchId, initial }: { churchId: string; initial: Settings }) {
    const t = useTranslations("WhatsApp");
    const call = useServerAction();
    const [pending, startTransition] = useTransition();
    const [settings, setSettings] = useState(initial);
    const [selection, setSelection] = useState(initial.provider);
    const items = { off: t("off"), evolution: t("evolution"), meta: t("meta") };
    const canPair = settings.provider === "evolution" && settings.choices.includes("evolution");
    const [pairing, setPairing] = useState(!!initial.qr);
    const [needsInitialRead, setNeedsInitialRead] = useState(initial.provider === "evolution");

    // Every card of the page shares the Church's version: once the page brings a newer one, this card sends that one, and
    // a pairing in progress stays. With another provider, chosen elsewhere, an untouched card shows it; an edited one keeps
    // its old version, so saving over that choice is refused.
    if (Date.parse(initial.updatedAt) > Date.parse(settings.updatedAt)) {
        if (initial.provider === settings.provider) {
            setSettings({ ...settings, choices: initial.choices, updatedAt: initial.updatedAt });
        } else if (selection === settings.provider) {
            setSettings(initial);
            setSelection(initial.provider);
            setPairing(false);
            setNeedsInitialRead(initial.provider === "evolution");
        }
    }

    useEffect(() => {
        if ((!pairing && !needsInitialRead) || pending) return;
        const timeout = setTimeout(
            () => {
                startTransition(async () => {
                    const result = await call(readChurchWhatsAppSettings, churchId);
                    setNeedsInitialRead(false);
                    if (result.ok) {
                        setSettings(result.data);
                        setSelection(result.data.provider);
                        setPairing(
                            (previous) =>
                                result.data.status === "awaitingConnection" &&
                                !result.data.connectionProblem &&
                                (previous || !!result.data.qr),
                        );
                    } else {
                        setPairing(false);
                        setSettings((current) => ({ ...current, qr: null }));
                        toastFailure(result);
                    }
                });
            },
            needsInitialRead ? 0 : 3000,
        );
        return () => clearTimeout(timeout);
    }, [call, churchId, needsInitialRead, pairing, pending]);

    function save() {
        startTransition(async () => {
            const result = await call(saveChurchWhatsAppSettings, churchId, { provider: selection }, settings.updatedAt);
            if (!result.ok) {
                toastFailure(result);
                return;
            }
            setPairing(false);
            setSettings(result.data);
            toast.success(t("saved"));
        });
    }

    function pair() {
        startTransition(async () => {
            const result = await call(beginEvolutionPairing, churchId, settings.updatedAt);
            if (result.ok) {
                setSettings(result.data);
                setPairing(result.data.status === "awaitingConnection");
            } else toastFailure(result);
        });
    }

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("churchTitle")}</CardTitle>
            </CardHeader>
            <CardContent>
                <FieldGroup>
                    <Field>
                        <FieldLabel htmlFor="whatsapp-provider">{t("provider")}</FieldLabel>
                        <Select items={items} value={selection} onValueChange={(value: Provider | null) => value && setSelection(value)}>
                            <SelectTrigger id="whatsapp-provider">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="off">{items.off}</SelectItem>
                                {(["evolution", "meta"] as const).map(
                                    (provider) =>
                                        (settings.choices.includes(provider) || settings.provider === provider) && (
                                            <SelectItem key={provider} value={provider} disabled={!settings.choices.includes(provider)}>
                                                {items[provider]}
                                            </SelectItem>
                                        ),
                                )}
                            </SelectContent>
                        </Select>
                    </Field>
                    <div className="flex flex-wrap items-center gap-3">
                        <Button disabled={pending || selection === settings.provider} onClick={save}>
                            {t("save")}
                        </Button>
                        <span role="status">
                            <Badge variant={settings.status === "connected" ? "default" : "outline"}>{t(settings.status)}</Badge>
                        </span>
                        {canPair && settings.status !== "connected" && (
                            <Button variant="outline" disabled={pending} onClick={pair}>
                                {t(settings.qr ? "refreshQr" : settings.connectionProblem ? "reconnect" : "connect")}
                            </Button>
                        )}
                    </div>
                    {settings.connectionProblem && (
                        <p role="alert" className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
                            {t("disconnected")}
                        </p>
                    )}
                    {settings.qr && (
                        <div className="space-y-2">
                            <p>{t("qrInstructions")}</p>
                            <Image
                                unoptimized
                                src={settings.qr}
                                alt={t("qrAlt")}
                                width={224}
                                height={224}
                                className="h-auto max-w-full rounded-md"
                            />
                        </div>
                    )}
                </FieldGroup>
            </CardContent>
        </Card>
    );
}
