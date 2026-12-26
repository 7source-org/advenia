"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ComponentProps, type FormEvent, useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";
import { ActionFailure } from "@/components/action-failure";
import { useActiveTab } from "@/components/address-tabs";
import { PendingButton } from "@/components/pending-button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { churchWhatsAppSettingsSchema, whatsAppProviderSchema } from "@/features/whatsapp/schemas";
import { ReadError, usePrivateCache, usePrivateRead } from "@/hooks/use-private-read";
import { useServerAction } from "@/hooks/use-server-action";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { beginEvolutionPairing, saveChurchWhatsAppSettings } from "./whatsapp-actions";

type Settings = z.infer<typeof churchWhatsAppSettingsSchema>;
type Provider = z.infer<typeof whatsAppProviderSchema>;
type Failure = NonNullable<ComponentProps<typeof ActionFailure>["failure"]>;

const POLL_MS = 3000;

export function ChurchWhatsAppSettings({
    churchId,
    initial,
    active,
}: {
    churchId: string;
    initial: Settings;
    /** Whether the WhatsApp tab is shown; defaults to reading from `AddressTabs` (or true outside one). */
    active?: boolean;
}) {
    const t = useTranslations("WhatsApp");
    const common = useTranslations("Common");
    const tErrors = useTranslations("Errors");
    const tCodes = useTranslations("Errors.codes");
    const call = useServerAction();
    const router = useRouter();
    const cache = usePrivateCache({ churchId });
    const [saving, startSave] = useTransition();
    const [pairingRequest, startPair] = useTransition();
    const [loadingCurrent, startLoadingCurrent] = useTransition();
    const [loads, setLoads] = useState(0);
    const [seenLoads, setSeenLoads] = useState(0);
    const [settings, setSettings] = useState(initial);
    const [selection, setSelection] = useState(initial.provider);
    const [actionFailure, setActionFailure] = useState<Failure | null>(null);
    const items = { off: t("off"), evolution: t("evolution"), meta: t("meta") };
    const canPair = settings.provider === "evolution" && settings.choices.includes("evolution");
    const [pairing, setPairing] = useState(!!initial.qr);
    const [needsInitialRead, setNeedsInitialRead] = useState(initial.provider === "evolution");
    const [seenPolled, setSeenPolled] = useState<Settings | undefined>(undefined);

    const activeTab = useActiveTab();
    const visible = active ?? (activeTab === undefined || activeTab === "whatsapp");
    const [visited, setVisited] = useState(visible);
    if (visible && !visited) setVisited(true);

    const dirty = selection !== settings.provider;
    const { ask, question } = useUnsavedChanges(dirty, { staysOnPage: true });

    if (loads !== seenLoads) {
        setSeenLoads(loads);
        setSettings(initial);
        setSelection(initial.provider);
        setPairing(!!initial.qr);
        setNeedsInitialRead(initial.provider === "evolution");
        setActionFailure(null);
    }

    // Every card of the page shares the Church's version: once the page brings a newer one, this card sends that one, and
    // a pairing in progress stays. With another provider, chosen elsewhere, an untouched card shows it; an edited one keeps
    // its old version, so saving over that choice is refused.
    if (Date.parse(initial.updatedAt) > Date.parse(settings.updatedAt)) {
        if (initial.provider === settings.provider) {
            setSettings({ ...settings, choices: initial.choices, updatedAt: initial.updatedAt });
        } else if (!dirty) {
            setSettings(initial);
            setSelection(initial.provider);
            setPairing(false);
            setNeedsInitialRead(initial.provider === "evolution");
        }
    }

    const path = `/api/v1/churches/${churchId}/whatsapp-settings`;
    const shouldRead = visited && (needsInitialRead || pairing);
    const { data: polled, error: readError } = usePrivateRead<Settings>({ churchId }, path, {
        enabled: shouldRead,
        paused: !visible,
        every: pairing ? POLL_MS : 0,
        onFocus: false,
    });

    if (polled && polled !== seenPolled) {
        setSeenPolled(polled);
        setNeedsInitialRead(false);
        const nextPairing = polled.status === "awaitingConnection" && !polled.connectionProblem && (pairing || !!polled.qr);
        setPairing(nextPairing);
        if (polled.provider === settings.provider) {
            setSettings(polled);
        } else if (!dirty) {
            // Untouched: follow the provider someone else chose
            setSettings(polled);
            setSelection(polled.provider);
        } else {
            // User is choosing another provider: keep their selection and old version so saving over someone else's choice is refused
            setSettings((current) => ({ ...polled, provider: current.provider, updatedAt: current.updatedAt }));
        }
    }

    const readFailure: Failure | null = readError
        ? {
              code: readError instanceof ReadError ? readError.code : undefined,
              error:
                  readError instanceof ReadError && tCodes.has(readError.code as never)
                      ? tCodes(readError.code as never)
                      : tErrors("internal"),
          }
        : null;

    function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (saving) return;
        setActionFailure(null);
        if (!dirty) {
            toast.success(common("unchanged"));
            return;
        }
        startSave(async () => {
            const result = await call(saveChurchWhatsAppSettings, churchId, { provider: selection }, settings.updatedAt);
            if (!result.ok) {
                setActionFailure(result);
                return;
            }
            setPairing(false);
            setNeedsInitialRead(false);
            setSettings(result.data);
            setSelection(result.data.provider);
            cache.write(path, () => result.data);
            toast.success(t("saved"));
        });
    }

    function pair() {
        setActionFailure(null);
        startPair(async () => {
            const result = await call(beginEvolutionPairing, churchId, settings.updatedAt);
            if (result.ok) {
                setSettings(result.data);
                setPairing(result.data.status === "awaitingConnection");
                cache.write(path, () => result.data);
            } else {
                setActionFailure(result);
            }
        });
    }

    function loadCurrent() {
        startLoadingCurrent(() => {
            // eslint-disable-next-line advenia/refresh-with-reason -- reloading the record after a version conflict
            router.refresh();
            setLoads((count) => count + 1);
        });
    }

    const failure = actionFailure ?? (visible ? readFailure : null);

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("churchTitle")}</CardTitle>
            </CardHeader>
            <CardContent>
                <form method="post" onSubmit={handleSubmit} noValidate>
                    <FieldGroup>
                        <Field>
                            <FieldLabel htmlFor="whatsapp-provider">{t("provider")}</FieldLabel>
                            <Select
                                items={items}
                                value={selection}
                                onValueChange={(value: Provider | null) => value && setSelection(value)}>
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
                        <ActionFailure failure={failure ?? undefined} current={{ load: () => ask(loadCurrent), loading: loadingCurrent }} />
                        <div className="flex flex-wrap items-center gap-3">
                            <PendingButton type="submit" pending={saving} pendingLabel={common("saving")}>
                                {t("save")}
                            </PendingButton>
                            <span role="status">
                                <Badge variant={settings.status === "connected" ? "default" : "outline"}>{t(settings.status)}</Badge>
                            </span>
                            {canPair && settings.status !== "connected" && (
                                <PendingButton type="button" variant="outline" pending={pairingRequest} disabled={saving} onClick={pair}>
                                    {t(settings.qr ? "refreshQr" : settings.connectionProblem ? "reconnect" : "connect")}
                                </PendingButton>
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
                </form>
                {question}
            </CardContent>
        </Card>
    );
}
