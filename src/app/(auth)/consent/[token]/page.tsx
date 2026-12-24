import { cookies, headers } from "next/headers";
import { getSession, sessionActor } from "@/lib/auth";
import { LOCALE_COOKIE, isLocale } from "@/i18n/config";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DatesInReaderTimeZone } from "@/components/dates-in-reader-time-zone";
import { getConsentPage, getRequestedWhatsAppAuthorization } from "@/features/privacy/service";
import { ApiError } from "@/lib/api/errors";
import { env } from "@/lib/env";
import { ConsentCard } from "./consent-card";
export async function generateMetadata(): Promise<Metadata> {
    return { title: (await getTranslations("Consent"))("title"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}
export default async function ConsentPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const t = await getTranslations("Consent");
    let data;
    let authorization;
    let reason: "invalid" | "expired" = "invalid";
    try {
        const [session, cookieStore, headerStore] = await Promise.all([getSession(), cookies(), headers()]);
        const cookieLanguage = cookieStore.get(LOCALE_COOKIE)?.value;
        data = await getConsentPage(
            session ? sessionActor(session.user, session.session.id) : null,
            token,
            !isLocale(session?.user.locale) && isLocale(cookieLanguage) ? cookieLanguage : undefined,
            headerStore.get("accept-language") ?? undefined,
        );
        authorization = await getRequestedWhatsAppAuthorization(null, token);
    } catch (error) {
        if (!(error instanceof ApiError) || ![404, 409].includes(error.status)) throw error;
        reason = error.code === "CONSENT_LINK_EXPIRED" ? "expired" : "invalid";
    }
    return data && authorization ? (
        <>
            <DatesInReaderTimeZone />
            <ConsentCard token={token} appUrl={env.NEXT_PUBLIC_APP_URL} data={data} authorization={authorization} />
        </>
    ) : (
        <div className="rounded-xl border bg-card p-6">
            <h1 className="type-title">{t("title")}</h1>
            <p>{t(reason)}</p>
        </div>
    );
}
