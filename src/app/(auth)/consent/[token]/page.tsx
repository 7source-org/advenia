import { cookies, headers } from "next/headers";
import { getSession, sessionActor } from "@/lib/auth";
import { LOCALE_COOKIE, isLocale } from "@/i18n/config";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DatesInReaderTimeZone } from "@/components/dates-in-reader-time-zone";
import { getConsentPage, getRequestedWhatsAppAuthorization } from "@/features/privacy/service";
import { env } from "@/lib/env";
import { LinkUnavailable } from "../../access-card";
import { AccessFrame } from "../../access-frame";
import { linkMetadata, readLink } from "../../link-page";
import { ConsentCard } from "./consent-card";
export async function generateMetadata(): Promise<Metadata> {
    return linkMetadata((await getTranslations("Consent"))("title"));
}
export default async function ConsentPage({ params }: { params: Promise<{ token: string }> }) {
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
    return (
        <AccessFrame>
            <DatesInReaderTimeZone />
            <ConsentCard token={token} appUrl={env.NEXT_PUBLIC_APP_URL} {...opened} />
        </AccessFrame>
    );
}
