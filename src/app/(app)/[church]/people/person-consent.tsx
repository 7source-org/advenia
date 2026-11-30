"use client";
import { useTransition } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { PersonView } from "./person-view";
import { requestConsentAction } from "./actions";
export function ConsentBadge({ person }: { person: PersonView }) {
    const t = useTranslations("Consent");
    return person.consent && <Badge variant="outline">{t(`states.${person.consent.state}`)}</Badge>;
}
export function PersonConsent({ churchId, person }: { churchId: string; person: PersonView }) {
    const t = useTranslations("Consent");
    const format = useFormatter();
    const router = useRouter();
    const [pending, start] = useTransition();
    const consent = person.consent;
    if (!consent) return null;
    const send = () =>
        start(async () => {
            const result = await requestConsentAction(churchId, person.id);
            if (!result.ok) toast.error(result.error);
            else {
                toast.success(t("sent"));
                router.refresh();
            }
        });
    return (
        <section className="flex flex-col items-start gap-3 border-b pb-4">
            <h3 className="font-medium">{t("heading")}</h3>
            <ConsentBadge person={person} />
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
                        channel: consent.channel ?? "",
                    })}
                </p>
            )}
            {person.active && consent.state !== "given" && (
                <Button disabled={pending || !person.email} variant="outline" onClick={send}>
                    {t(consent.state === "pending" || consent.state === "expired" ? "resend" : "request")}
                </Button>
            )}
        </section>
    );
}
