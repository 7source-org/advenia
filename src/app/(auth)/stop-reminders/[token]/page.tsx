import type { Metadata } from "next";
import { cache } from "react";
import { NextIntlClientProvider } from "next-intl";
import { getTranslations } from "next-intl/server";
import { getStopReminders } from "@/features/stop-reminders/service";
import { messagesFor } from "@/i18n/messages";
import { LinkUnavailable } from "../../access-card";
import { AccessFrame } from "../../access-frame";
import { linkMetadata, readLink } from "../../link-page";
import { StopRemindersCard } from "./stop-reminders-card";

/** The link's Person, or that the token is not valid; read once per request (metadata and page). */
const viewOf = cache((token: string) => readLink(() => getStopReminders(null, token)));

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
    const { data: view } = await viewOf((await params).token);
    const t = view ? await getTranslations({ locale: view.language, namespace: "StopReminders" }) : await getTranslations("StopReminders");
    return linkMetadata(t("title"));
}

/** A reminder's "stop reminders" link: shows whose reminders, in their language; only the button turns them off. */
export default async function StopRemindersPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const { data: view } = await viewOf(token);
    if (!view) {
        const t = await getTranslations("StopReminders");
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
                    <StopRemindersCard token={token} initial={view} />
                </div>
            </NextIntlClientProvider>
        </AccessFrame>
    );
}
