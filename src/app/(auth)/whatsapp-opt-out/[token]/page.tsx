import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getTranslations } from "next-intl/server";
import { cache } from "react";
import { getWhatsAppOptOut } from "@/features/whatsapp/service";
import { messagesFor } from "@/i18n/messages";
import { LinkUnavailable } from "../../access-card";
import { AccessFrame } from "../../access-frame";
import { linkMetadata, readLink } from "../../link-page";
import { WhatsAppOptOutCard } from "./whatsapp-opt-out-card";

type PageProps = { params: Promise<{ token: string }> };

const viewOf = cache((token: string) => readLink(() => getWhatsAppOptOut(null, token)));

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
    const { data: view } = await viewOf((await params).token);
    const t = view
        ? await getTranslations({ locale: view.language, namespace: "WhatsAppOptOut" })
        : await getTranslations("WhatsAppOptOut");
    return linkMetadata(t("title"));
}

export default async function WhatsAppOptOutPage({ params }: PageProps) {
    const { token } = await params;
    const { data: view } = await viewOf(token);
    if (!view) {
        const t = await getTranslations("WhatsAppOptOut");
        return (
            <AccessFrame>
                <LinkUnavailable title={t("title")} description={t("invalid")} />
            </AccessFrame>
        );
    }
    return (
        <AccessFrame>
            <NextIntlClientProvider locale={view.language} messages={await messagesFor(view.language)}>
                <div lang={view.language}>
                    <WhatsAppOptOutCard token={token} initial={view} />
                </div>
            </NextIntlClientProvider>
        </AccessFrame>
    );
}
