import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getTranslations } from "next-intl/server";
import { cache } from "react";
import { getWhatsAppOptOut } from "@/features/whatsapp/service";
import { messagesFor } from "@/i18n/messages";
import { ApiError } from "@/lib/api/errors";
import { WhatsAppOptOutCard } from "./whatsapp-opt-out-card";

type PageProps = { params: Promise<{ token: string }> };

const viewOf = cache(async (token: string) => {
    try {
        return await getWhatsAppOptOut(null, token);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
    }
});

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
    const view = await viewOf((await params).token);
    const t = view
        ? await getTranslations({ locale: view.language, namespace: "WhatsAppOptOut" })
        : await getTranslations("WhatsAppOptOut");
    return { title: t("title"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default async function WhatsAppOptOutPage({ params }: PageProps) {
    const { token } = await params;
    const view = await viewOf(token);
    if (!view) {
        const t = await getTranslations("WhatsAppOptOut");
        return (
            <div className="rounded-xl border bg-card p-6">
                <h1 className="type-title">{t("title")}</h1>
                <p>{t("invalid")}</p>
            </div>
        );
    }
    return (
        <div lang={view.language}>
            <NextIntlClientProvider locale={view.language} messages={await messagesFor(view.language)}>
                <WhatsAppOptOutCard token={token} initial={view} />
            </NextIntlClientProvider>
        </div>
    );
}
