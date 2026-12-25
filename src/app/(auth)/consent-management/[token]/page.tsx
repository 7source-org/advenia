import { headers } from "next/headers";
import { getSession, sessionActor } from "@/lib/auth";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DatesInReaderTimeZone } from "@/components/dates-in-reader-time-zone";
import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { getConsentManagement, getManagedWhatsAppAuthorization } from "@/features/privacy/service";
import { withMessages } from "@/i18n/area-messages";
import { LinkUnavailable } from "../../access-card";
import { AccessFrame } from "../../access-frame";
import { linkMetadata, readLink } from "../../link-page";
import { noticeLanguage } from "../../notice-language";
import { ManagementCard } from "./management-card";
export async function generateMetadata(): Promise<Metadata> {
    return linkMetadata((await getTranslations("ConsentManagement"))("title"));
}
async function ConsentPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const t = await getTranslations("ConsentManagement");
    const { data: opened, refused } = await readLink(async () => {
        const [session, headerStore, language] = await Promise.all([getSession(), headers(), noticeLanguage()]);
        const data = await getConsentManagement(
            session ? sessionActor(session.user, session.session.id) : null,
            token,
            language,
            headerStore.get("accept-language") ?? undefined,
        );
        return { data, authorization: await getManagedWhatsAppAuthorization(null, token) };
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
        <AccessFrame width="document">
            <DatesInReaderTimeZone />
            <ManagementCard
                token={token}
                data={{
                    church: data.notice.church.name,
                    person: data.person,
                    consent: data.consent,
                    whatsAppDestinations: data.whatsAppDestinations,
                }}
                consentedNotice={<PrivacyNoticeView notice={data.consentedNotice} />}
                currentNotice={<PrivacyNoticeView notice={data.notice} />}
                authorization={authorization}
            />
        </AccessFrame>
    );
}

export default withMessages("(auth)/consent-management/[token]/page", ConsentPage);
