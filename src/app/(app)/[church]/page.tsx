import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { OwnConsentActions } from "@/components/privacy/own-consent-actions";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { noticePublished, getOwnConsentPrompt } from "@/features/privacy/service";
import { requireSession } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "./current-church";
import { PrivacySetupCard } from "./privacy-setup-card";

type ChurchPageProps = { params: Promise<{ church: string }> };

export async function generateMetadata({ params }: ChurchPageProps): Promise<Metadata> {
    const { church } = await currentChurch((await params).church);
    return { title: church.name };
}

/** Church Home (placeholder: the personal Home and the role dashboards replace it). Its screens are in the menu. */
export default async function ChurchHomePage({ params }: ChurchPageProps) {
    const context = await currentChurch((await params).church);
    const { church } = context;
    const { user } = await requireSession();
    const t = await getTranslations("ChurchHome");
    // Its administrators set up the Church's privacy until the notice's version 1 is out
    const showPrivacySetup = can(context, "church:administer") && !(await noticePublished(context));

    const consentPrompt = await getOwnConsentPrompt(context);
    const consent = await getTranslations("Consent");

    return (
        <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-1">
                <h1 className="type-title">{church.name}</h1>
                <p className="text-muted-foreground">{t("greeting", { name: user.name })}</p>
                <p className="text-muted-foreground">{t("placeholder")}</p>
            </div>
            {consentPrompt && (
                <section className="space-y-4 rounded-xl border bg-card p-6 text-card-foreground">
                    <h2 className="type-heading">{consent("title")}</h2>
                    <PrivacyNoticeView notice={consentPrompt.notice} />
                    <OwnConsentActions
                        churchId={church.id}
                        answer={{ language: consentPrompt.notice.language, version: consentPrompt.notice.version }}
                    />
                </section>
            )}
            {showPrivacySetup && (
                <PrivacySetupCard
                    church={{ id: church.id, name: church.name, country: church.country, version: church.updatedAt.toISOString() }}
                    noticeHref={`/${church.slug}/privacy-notice`}
                    contact={church.dataProtectionContact}
                    administrator={{ name: user.name, email: user.email }}
                />
            )}
        </div>
    );
}
