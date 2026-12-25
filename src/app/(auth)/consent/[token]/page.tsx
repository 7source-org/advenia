import { cookies, headers } from "next/headers";
import { getSession, sessionActor } from "@/lib/auth";
import { LOCALE_COOKIE, isLocale } from "@/i18n/config";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DatesInReaderTimeZone } from "@/components/dates-in-reader-time-zone";
import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { getConsentPage, getRequestedWhatsAppAuthorization } from "@/features/privacy/service";
import { withMessages } from "@/i18n/area-messages";
import { env } from "@/lib/env";
import { LinkUnavailable } from "../../access-card";
import { AccessFrame } from "../../access-frame";
import { linkMetadata, readLink } from "../../link-page";
import { ConsentCard } from "./consent-card";
export async function generateMetadata(): Promise<Metadata> {
    return linkMetadata((await getTranslations("Consent"))("title"));
}
async function ConsentPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const t = await getTranslations("Consent");
    const { data: opened, refused } = await readLink(async () => {
        const [session, cookieStore, headerStore] = await Promise.all([getSession(), cookies(), headers()]);
        const cookieLanguage = cookieStore.get(LOCALE_COOKIE)?.value;
        const data = await getConsentPage(
            session ? sessionActor(session.user, session.session.id) : null,
            token,
            !isLocale(session?.user.locale) && isLocale(cookieLanguage) ? cookieLanguage : undefined,
            headerStore.get("accept-language") ?? undefined,
        );
        return { data, authorization: await getRequestedWhatsAppAuthorization(null, token) };
    });
    if (!opened) {
        return (
            <AccessFrame>
                <LinkUnavailable title={t("title")} description={t(refused)} />
            </AccessFrame>
        );
    }
    const { data, authorization } = opened;
    return (
        <AccessFrame>
            <DatesInReaderTimeZone />
            <ConsentCard
                token={token}
                appUrl={env.NEXT_PUBLIC_APP_URL}
                data={{
                    person: data.person,
                    minor: data.minor,
                    notice: { church: data.notice.church, language: data.notice.language, version: data.notice.version },
                }}
                notice={<PrivacyNoticeView notice={data.notice} />}
                authorization={authorization}
            />
        </AccessFrame>
    );
}

export default withMessages("(auth)/consent/[token]/page", ConsentPage);
