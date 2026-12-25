import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { cache } from "react";
import { Badge } from "@/components/ui/badge";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { assignmentRole, myChurchPath } from "@/features/notifications/schemas";
import { getWhatsAppAction } from "@/features/notifications/service";
import { assignmentWhen } from "@/lib/email/templates";
import { AccessCard, LinkUnavailable } from "../../access-card";
import { AccessFrame } from "../../access-frame";
import { linkMetadata, readLink } from "../../link-page";

type PageProps = { params: Promise<{ token: string }> };

/** What the token opens, or that it is not valid; read once per request (metadata and page). */
const viewOf = cache((token: string) => readLink(() => getWhatsAppAction(null, token)));

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
    const { data: view } = await viewOf((await params).token);
    const t =
        view?.type === "details"
            ? await getTranslations({ locale: view.language, namespace: "WhatsAppAction" })
            : await getTranslations("WhatsAppAction");
    return linkMetadata(t("title"));
}

/**
 * Where a Meta template button lands on this Instance. The grouped details of the Notification, each Assignment with
 * its Response link: opening changes nothing, only answering on the Response link does. A Consent request or a login's
 * Church page opens its own page.
 */
export default async function WhatsAppActionPage({ params }: PageProps) {
    const { token } = await params;
    const { data: view } = await viewOf(token);
    if (view?.type === "consent") redirect(`/consent/${view.consentToken}`);
    if (view?.type === "church") redirect(myChurchPath(view.churchId));
    if (!view) {
        const t = await getTranslations("WhatsAppAction");
        return (
            <AccessFrame>
                <LinkUnavailable title={t("title")} description={t("invalid")} />
            </AccessFrame>
        );
    }
    const locale = view.language;
    const t = await getTranslations({ locale, namespace: "WhatsAppAction" });
    const intro = { name: view.person.name, church: view.church.name };
    return (
        <AccessFrame>
            <div lang={locale}>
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
                                    <Link className="w-fit underline underline-offset-4" href={`/respond/${item.responseToken}`}>
                                        {t("respond", { role: assignmentRole(item) })}
                                    </Link>
                                )}
                            </li>
                        ))}
                    </ul>
                    {view.notes.length > 0 && (
                        <section className="flex flex-col gap-2">
                            <h2 className="type-heading">{t("notes")}</h2>
                            {view.notes.map(({ ministry, note }) => (
                                <p key={ministry}>
                                    <span className="font-medium">{ministry}: </span>
                                    {note}
                                </p>
                            ))}
                        </section>
                    )}
                    <Link
                        className="w-fit text-muted-foreground underline underline-offset-4"
                        href={`/whatsapp-opt-out/${view.optOutToken}`}>
                        {t("optOut")}
                    </Link>
                    {view.welcomeSubject && <WelcomePhrase subject={view.welcomeSubject} language={locale} className="pt-0" />}
                </AccessCard>
            </div>
        </AccessFrame>
    );
}
