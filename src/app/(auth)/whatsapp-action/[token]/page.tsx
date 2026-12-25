import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { assignmentRole, myChurchPath } from "@/features/notifications/schemas";
import { readWhatsAppAction } from "@/i18n/link-pages";
import { assignmentWhen } from "@/lib/email/templates";
import { AccessCard, LinkUnavailable } from "../../access-card";
import { AccessFrame } from "../../access-frame";
import { linkMetadata, readLink } from "../../link-page";

export async function generateMetadata(): Promise<Metadata> {
    return linkMetadata((await getTranslations("WhatsAppAction"))("title"));
}

/**
 * Where a Meta template button lands on this Instance. The grouped details of the Notification, each Assignment with
 * its Response link: opening changes nothing, only answering on the Response link does. A Consent request or a login's
 * Church page opens its own page.
 *
 * Its links load a document (`a`, not `Link`): another link page may be in another language, `<html>` included.
 */
export default async function WhatsAppActionPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const { data: view } = await readLink(() => readWhatsAppAction(token));
    if (view?.type === "consent") redirect(`/consent/${view.consentToken}`);
    if (view?.type === "church") redirect(myChurchPath(view.churchId));
    const [t, locale] = await Promise.all([getTranslations("WhatsAppAction"), getLocale()]);
    if (!view) {
        return (
            <AccessFrame>
                <LinkUnavailable title={t("title")} description={t("invalid")} />
            </AccessFrame>
        );
    }
    const intro = { name: view.person.name, church: view.church.name };
    return (
        <AccessFrame>
            <AccessCard title={t("title")} description={view.guardian ? t("guardianIntro", intro) : t("intro", intro)}>
                <ul className="flex flex-col gap-3" aria-label={t("assignments")}>
                    {view.assignments.map((item) => (
                        <li key={`${item.assignmentId}:${item.change}`} className="flex flex-col gap-1 rounded-lg border p-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium">{item.service}</span>
                                <Badge variant="outline">{t(`changes.${item.change}`)}</Badge>
                            </div>
                            <span>{assignmentRole(item)}</span>
                            <span className="text-muted-foreground">{assignmentWhen(locale, item)}</span>
                            {item.responseToken && (
                                <a className="w-fit underline underline-offset-4" href={`/respond/${item.responseToken}`}>
                                    {t("respond", { role: assignmentRole(item) })}
                                </a>
                            )}
                        </li>
                    ))}
                </ul>
                {view.notes.length > 0 && (
                    <section className="flex flex-col gap-2">
                        <h2 className="type-heading">{t("notes")}</h2>
                        {view.notes.map(({ ministry, note }) => (
                            <p key={ministry} className="break-words whitespace-pre-line">
                                <span className="font-medium">{ministry}: </span>
                                {note}
                            </p>
                        ))}
                    </section>
                )}
                <a className="w-fit text-muted-foreground underline underline-offset-4" href={`/whatsapp-opt-out/${view.optOutToken}`}>
                    {t("optOut")}
                </a>
                {view.welcomeSubject && <WelcomePhrase subject={view.welcomeSubject} className="pt-0" />}
            </AccessCard>
        </AccessFrame>
    );
}
