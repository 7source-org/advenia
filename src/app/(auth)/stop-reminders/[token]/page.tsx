import type { Metadata } from "next";
import { cache } from "react";
import { NextIntlClientProvider } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { StopReminders } from "@/features/stop-reminders/schemas";
import { getStopReminders } from "@/features/stop-reminders/service";
import { messagesFor } from "@/i18n/messages";
import { ApiError } from "@/lib/api/errors";
import { StopRemindersCard } from "./stop-reminders-card";

/** The link's Person, or null when the token is not valid; read once per request (metadata and page). */
const viewOf = cache(async (token: string): Promise<StopReminders | null> => {
    try {
        return await getStopReminders(null, token);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
    }
});

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
    const view = await viewOf((await params).token);
    const t = view ? await getTranslations({ locale: view.language, namespace: "StopReminders" }) : await getTranslations("StopReminders");
    return { title: t("title"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/** A reminder's "stop reminders" link: shows whose reminders, in their language; only the button turns them off. */
export default async function StopRemindersPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const view = await viewOf(token);
    if (!view) {
        const t = await getTranslations("StopReminders");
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
                <StopRemindersCard token={token} initial={view} />
            </NextIntlClientProvider>
        </div>
    );
}
