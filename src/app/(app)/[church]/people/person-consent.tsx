"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { consentChannelKind } from "@/features/privacy/schemas";
import { selectElementText, useCopy } from "@/hooks/use-copy";
import { useServerAction } from "@/hooks/use-server-action";
import { isLocale, localeNames } from "@/i18n/config";
import { ConsentBadge } from "./person-badges";
import type { PersonView } from "./person-view";
import { requestConsentAction, copyConsentLinkAction } from "./actions";

export function PersonConsent({ churchId, person, canRequest = true }: { churchId: string; person: PersonView; canRequest?: boolean }) {
    const t = useTranslations("Consent");
    const tCommon = useTranslations("Common");
    const call = useServerAction();
    const format = useFormatter();
    const [pending, start] = useTransition();
    const { copied, copy: copyToClipboard, reset: resetCopy } = useCopy();
    const [manualLink, setManualLink] = useState<{ personId: string; url: string } | null>(null);
    const manualInputRef = useRef<HTMLInputElement>(null);
    const shownManualLink = manualLink?.personId === person.id ? manualLink.url : null;

    useEffect(() => {
        if (shownManualLink) selectElementText(manualInputRef.current);
    }, [shownManualLink]);

    const consent = person.consent;
    if (!consent) return null;
    const channelKind = consentChannelKind(consent.channel);
    const hasContact = Boolean(
        person.minor
            ? person.guardian === undefined
                ? person.email !== undefined
                : person.guardian?.email || person.guardian?.phone
            : person.email || person.phone,
    );
    const proofLanguage = isLocale(consent.language) ? localeNames[consent.language] : (consent.language ?? "");
    const send = () =>
        start(async () => {
            const result = await call(requestConsentAction, churchId, person.id);
            if (!result.ok) toastFailure(result);
            else {
                toast.success(t("sent"));
            }
        });
    const copy = () => {
        // Start both the Server Action and the clipboard write synchronously inside the click gesture (Safari rejects writes after `await`)
        const actionPromise = call(copyConsentLinkAction, churchId, person.id);
        const urlPromise = actionPromise.then((result) => {
            if (!result.ok) throw new Error("ACTION_FAILED");
            return result.data.url;
        });
        urlPromise.catch(() => undefined);
        const copyPromise = copyToClipboard(urlPromise);

        start(async () => {
            const result = await actionPromise;
            if (!result.ok) {
                resetCopy();
                toastFailure(result);
                return;
            }
            const ok = await copyPromise;
            if (ok) {
                setManualLink(null);
                toast.success(t("copied"));
            } else {
                setManualLink({ personId: person.id, url: result.data.url });
            }
        });
    };
    return (
        <section className="flex flex-col items-start gap-3 border-b pb-4">
            <h3 className="font-medium">{t("heading")}</h3>
            <ConsentBadge person={person} />
            {person.guardian && (
                <div className="text-base">
                    <p>
                        {t("guardian")}: {person.guardian.name}
                    </p>
                    <p>{person.guardian.email}</p>
                    <p>{person.guardian.phone}</p>
                </div>
            )}
            {consent.sentAt && <p>{t("sentAt", { date: format.dateTime(new Date(consent.sentAt), "text") })}</p>}
            {consent.expiresAt && consent.state === "pending" && (
                <p>{t("expiresAt", { date: format.dateTime(new Date(consent.expiresAt), "text") })}</p>
            )}
            {consent.date && (
                <p className="text-base">
                    {t("proof", {
                        date: format.dateTime(new Date(consent.date), "text"),
                        version: consent.version ?? 0,
                        language: proofLanguage,
                        givenBy: t(consent.givenBy ?? "person"),
                        channel: channelKind ? t(`channels.${channelKind}`) : "",
                    })}
                </p>
            )}
            {canRequest && person.active && (consent.state !== "given" || (!person.minor && consent.givenBy === "guardian")) && (
                <>
                    <div className="flex flex-wrap gap-2">
                        <Button disabled={pending} variant="outline" onClick={copy}>
                            {copied ? tCommon("copied") : t("copy")}
                        </Button>
                        <Button
                            // A phone (the adult's, or a minor's Guardian's) may be asked on WhatsApp: the service checks the Church's channel
                            disabled={pending || !hasContact}
                            variant="outline"
                            onClick={send}>
                            {t(consent.state === "pending" || consent.state === "expired" ? "resend" : "request")}
                        </Button>
                    </div>
                    {!hasContact && (
                        <p className="text-sm text-muted-foreground" role="note">
                            {t(person.minor ? "guardianContactRequired" : "contactRequired")}
                        </p>
                    )}
                </>
            )}
            {shownManualLink && (
                <Input
                    ref={manualInputRef}
                    readOnly
                    value={shownManualLink}
                    aria-label={t("linkLabel")}
                    translate="no"
                    className="font-mono text-sm"
                />
            )}
            {/* Always present in the DOM so screen readers reliably announce manual-copy fallback (success is announced by the toast) */}
            <p role="status" className={shownManualLink ? "text-sm text-muted-foreground" : "sr-only"}>
                {shownManualLink ? t("copyFailedManual") : ""}
            </p>
        </section>
    );
}
