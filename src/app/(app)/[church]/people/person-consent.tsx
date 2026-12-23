"use client";
import { useTransition } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { consentChannelKind } from "@/features/privacy/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import type { PersonStatus, PersonView } from "./person-view";
import { requestConsentAction, copyConsentLinkAction } from "./actions";
export function ConsentBadge({ person }: { person: Pick<PersonStatus, "consent"> }) {
    const t = useTranslations("Consent");
    return person.consent && <Badge variant="outline">{t(`states.${person.consent.state}`)}</Badge>;
}
export function PersonConsent({ churchId, person, canRequest = true }: { churchId: string; person: PersonView; canRequest?: boolean }) {
    const t = useTranslations("Consent");
    const call = useServerAction();
    const format = useFormatter();
    const router = useRouter();
    const [pending, start] = useTransition();
    const consent = person.consent;
    if (!consent) return null;
    const channelKind = consentChannelKind(consent.channel);
    const send = () =>
        start(async () => {
            const result = await call(requestConsentAction, churchId, person.id);
            if (!result.ok) toastFailure(result);
            else {
                toast.success(t("sent"));
                router.refresh();
            }
        });
    const copy = () =>
        start(async () => {
            const result = await call(copyConsentLinkAction, churchId, person.id);
            if (!result.ok) {
                toastFailure(result);
                return;
            }
            try {
                await navigator.clipboard.writeText(result.data.url);
                toast.success(t("copied"));
                router.refresh();
            } catch {
                toast.error(t("copyFailed"));
            }
        });
    return (
        <section className="flex flex-col items-start gap-3 border-b pb-4">
            <h3 className="font-medium">{t("heading")}</h3>
            <ConsentBadge person={person} />
            {person.guardian && (
                <div className="text-sm">
                    <p>
                        {t("guardian")}: {person.guardian.name}
                    </p>
                    <p>{person.guardian.email}</p>
                    <p>{person.guardian.phone}</p>
                </div>
            )}
            {consent.sentAt && <p>{t("sentAt", { date: format.dateTime(new Date(consent.sentAt), { dateStyle: "long" }) })}</p>}
            {consent.expiresAt && consent.state === "pending" && (
                <p>{t("expiresAt", { date: format.dateTime(new Date(consent.expiresAt), { dateStyle: "long" }) })}</p>
            )}
            {consent.date && (
                <p className="text-sm">
                    {t("proof", {
                        date: format.dateTime(new Date(consent.date), { dateStyle: "long" }),
                        version: consent.version ?? 0,
                        language: consent.language ?? "",
                        givenBy: t(consent.givenBy ?? "person"),
                        channel: channelKind ? t(`channels.${channelKind}`) : "",
                    })}
                </p>
            )}
            {canRequest && person.active && (consent.state !== "given" || (!person.minor && consent.givenBy === "guardian")) && (
                <div className="flex flex-wrap gap-2">
                    <Button disabled={pending} variant="outline" onClick={copy}>
                        {t("copy")}
                    </Button>
                    <Button
                        // A phone (the adult's, or a minor's Guardian's) may be asked on WhatsApp: the service checks the Church's channel
                        disabled={
                            pending ||
                            !(person.minor
                                ? person.guardian === undefined
                                    ? person.email !== undefined
                                    : person.guardian?.email || person.guardian?.phone
                                : person.email || person.phone)
                        }
                        variant="outline"
                        onClick={send}>
                        {t(consent.state === "pending" || consent.state === "expired" ? "resend" : "request")}
                    </Button>
                </div>
            )}
        </section>
    );
}
