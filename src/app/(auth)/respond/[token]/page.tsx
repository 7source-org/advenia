import type { Metadata } from "next";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { announcedHour } from "@/components/format-service-hours";
import { WelcomePhrase } from "@/components/welcome-phrase";
import type { ResponseLink } from "@/features/response-links/schemas";
import type { Locale } from "@/i18n/config";
import { withMessages } from "@/i18n/area-messages";
import { assignmentWhen } from "@/lib/email/templates";
import { readResponseLink } from "@/i18n/link-pages";
import { LinkUnavailable } from "../../access-card";
import { AccessFrame } from "../../access-frame";
import { linkMetadata, readLink } from "../../link-page";
import { ResponseCard } from "./response-card";

export async function generateMetadata(): Promise<Metadata> {
    return linkMetadata((await getTranslations("ResponseLink"))("title"));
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
async function RespondPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const [{ data: view }, t, locale] = await Promise.all([
        readLink(() => readResponseLink(token)),
        getTranslations("ResponseLink"),
        getLocale(),
    ]);
    if (!view) {
        return (
            <AccessFrame>
                <LinkUnavailable title={t("title")} description={t("invalid")} />
            </AccessFrame>
        );
    }
    return (
        <AccessFrame>
            <ResponseCard
                token={token}
                view={view}
                when={view.assignment ? await whenOf(view.assignment, locale) : null}
                deadline={await deadlineOf(view.assignment?.confirmationDeadline ?? null, locale)}
                welcome={<WelcomePhrase subject="schedules" className="pt-2" />}
            />
        </AccessFrame>
    );
}

export default withMessages("(auth)/respond/[token]/page", RespondPage);
