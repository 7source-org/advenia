import type { Metadata } from "next";
import { cache } from "react";
import { NextIntlClientProvider } from "next-intl";
import { getFormatter, getTranslations } from "next-intl/server";
import { announcedHour } from "@/components/format-service-hours";
import { WelcomePhrase } from "@/components/welcome-phrase";
import type { ResponseLink } from "@/features/response-links/schemas";
import type { Locale } from "@/i18n/config";
import { messagesFor } from "@/i18n/messages";
import { assignmentWhen } from "@/lib/email/templates";
import { getResponseLink } from "@/features/response-links/service";
import { LinkUnavailable } from "../../access-card";
import { AccessFrame } from "../../access-frame";
import { linkMetadata, readLink } from "../../link-page";
import { ResponseCard } from "./response-card";

/** The Response link of the token, or that it is not valid; read once per request (metadata and page). */
const viewOf = cache((token: string) => readLink(() => getResponseLink(null, token)));

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
    const { data: view } = await viewOf((await params).token);
    const t = view ? await getTranslations({ locale: view.language, namespace: "ResponseLink" }) : await getTranslations("ResponseLink");
    return linkMetadata(t("title"));
}

/** "Saturday, November 4 · 09:00–10:30" in the Service's time zone, or its announced local hours while under review. */
async function whenOf(assignment: NonNullable<ResponseLink["assignment"]>, locale: Locale) {
    const { startsAt, endsAt, timeZone } = assignment;
    if (startsAt && endsAt) return assignmentWhen(locale, { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), timeZone });
    const format = await getFormatter({ locale });
    const day = format.dateTime(new Date(`${assignment.localDate}T12:00:00Z`), "text", {
        weekday: "long",
        year: undefined,
        timeZone: "UTC",
    });
    const t = await getTranslations({ locale, namespace: "ResponseLink" });
    return t("whenUnderReview", {
        day: `${day.charAt(0).toLocaleUpperCase(locale)}${day.slice(1)}`,
        start: announcedHour(format, assignment.startTime),
        end: announcedHour(format, assignment.endTime),
    });
}

async function deadlineOf(date: string | null, locale: Locale) {
    if (!date) return null;
    const format = await getFormatter({ locale });
    return format.dateTime(new Date(`${date}T12:00:00Z`), "text", { weekday: "long", year: undefined, timeZone: "UTC" });
}

/** A Response link: shows the Assignment in its Person's language; only the Confirm or Decline button answers. */
export default async function RespondPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const { data: view } = await viewOf(token);
    if (!view) {
        const t = await getTranslations("ResponseLink");
        return (
            <AccessFrame>
                <LinkUnavailable title={t("title")} description={t("invalid")} />
            </AccessFrame>
        );
    }
    const locale = view.language;
    const messages = await messagesFor(locale);
    return (
        <AccessFrame>
            <NextIntlClientProvider locale={locale} messages={messages}>
                <div lang={locale}>
                    <ResponseCard
                        token={token}
                        initial={view}
                        when={view.assignment ? await whenOf(view.assignment, locale) : null}
                        deadline={await deadlineOf(view.assignment?.confirmationDeadline ?? null, locale)}
                        welcome={<WelcomePhrase subject="schedules" language={locale} className="pt-2" />}
                    />
                </div>
            </NextIntlClientProvider>
        </AccessFrame>
    );
}
