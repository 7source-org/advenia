import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { getConsentPage } from "@/features/privacy/service";
import { ApiError } from "@/lib/api/errors";
import { ConsentCard } from "./consent-card";
export async function generateMetadata(): Promise<Metadata> {
    return { title: (await getTranslations("Consent"))("title"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}
export default async function ConsentPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const t = await getTranslations("Consent");
    let data;
    let reason: "invalid" | "expired" = "invalid";
    try {
        data = await getConsentPage(null, token, await getLocale());
    } catch (error) {
        if (!(error instanceof ApiError) || ![404, 409].includes(error.status)) throw error;
        reason = error.code === "CONSENT_LINK_EXPIRED" ? "expired" : "invalid";
    }
    return data ? (
        <ConsentCard token={token} data={data} />
    ) : (
        <div className="rounded-xl border bg-card p-6">
            <h1 className="type-title">{t("title")}</h1>
            <p>{t(reason)}</p>
        </div>
    );
}
