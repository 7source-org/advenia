import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { withMessages } from "@/i18n/area-messages";
import { readStopReminders } from "@/i18n/link-pages";
import { LinkUnavailable } from "../../access-card";
import { AccessFrame } from "../../access-frame";
import { linkMetadata, readLink } from "../../link-page";
import { StopRemindersCard } from "./stop-reminders-card";

export async function generateMetadata(): Promise<Metadata> {
    return linkMetadata((await getTranslations("StopReminders"))("title"));
}

/** A reminder's "stop reminders" link: shows whose reminders, in their language; only the button turns them off. */
async function StopRemindersPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const [{ data: view }, t] = await Promise.all([readLink(() => readStopReminders(token)), getTranslations("StopReminders")]);
    return (
        <AccessFrame>
            {view ? <StopRemindersCard token={token} view={view} /> : <LinkUnavailable title={t("title")} description={t("invalid")} />}
        </AccessFrame>
    );
}

export default withMessages("(auth)/stop-reminders/[token]/page", StopRemindersPage);
