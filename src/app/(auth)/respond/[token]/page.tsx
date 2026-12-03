import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getFormatter, getTranslations } from "next-intl/server";
import type { ResponseLink } from "@/features/response-links/schemas";
import type { Locale } from "@/i18n/config";
import { getResponseLink } from "@/features/response-links/service";
import { ApiError } from "@/lib/api/errors";
import { ResponseCard } from "./response-card";

export async function generateMetadata(): Promise<Metadata> {
    return { title: (await getTranslations("ResponseLink"))("title"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/** "Saturday, November 4 · 09:00–10:30" in the Service's time zone, or its announced local hours while under review. */
async function whenOf(assignment: NonNullable<ResponseLink["assignment"]>, locale: Locale) {
    const format = await getFormatter({ locale });
    const { startsAt, endsAt, timeZone } = assignment;
    const day = format.dateTime(startsAt ?? new Date(`${assignment.localDate}T12:00:00Z`), {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: startsAt ? timeZone : "UTC",
    });
    const hours =
        startsAt && endsAt
            ? format.dateTimeRange(startsAt, endsAt, { hour: "2-digit", minute: "2-digit", timeZone })
            : `${assignment.startTime}–${assignment.endTime}`;
    return `${day.charAt(0).toLocaleUpperCase(locale)}${day.slice(1)} · ${hours}`;
}

async function deadlineOf(date: string | null, locale: Locale) {
    if (!date) return null;
    const format = await getFormatter({ locale });
    return format.dateTime(new Date(`${date}T12:00:00Z`), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}

/** A Response link: shows the Assignment in its Person's language; only the Confirm or Decline button answers. */
export default async function RespondPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    let view: ResponseLink | null = null;
    try {
        view = await getResponseLink(null, token);
    } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
    }
    if (!view) {
        const t = await getTranslations("ResponseLink");
        return (
            <div className="rounded-xl border bg-card p-6">
                <h1 className="type-title">{t("title")}</h1>
                <p>{t("invalid")}</p>
            </div>
        );
    }
    const locale = view.language;
    const messages = (await import(`../../../../../messages/${locale}.json`)).default;
    return (
        <div lang={locale}>
            <NextIntlClientProvider locale={locale} messages={messages}>
                <ResponseCard
                    token={token}
                    initial={view}
                    when={view.assignment ? await whenOf(view.assignment, locale) : null}
                    deadline={await deadlineOf(view.assignment?.confirmationDeadline ?? null, locale)}
                />
            </NextIntlClientProvider>
        </div>
    );
}
