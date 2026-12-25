import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { DatesInReaderTimeZone } from "@/components/dates-in-reader-time-zone";
import { PrivacyDataBlock } from "@/components/privacy-data-block";
import { PrintDataButton } from "@/components/print-data-button";
import { buttonVariants } from "@/components/ui/button";
import { getManagedData } from "@/features/privacy/service";
import { withMessages } from "@/i18n/area-messages";
import { secondsToWait } from "@/lib/api/errors";
import { AccessCard, LinkUnavailable } from "../../../access-card";
import { AccessFrame } from "../../../access-frame";
import { linkMetadata, readLink } from "../../../link-page";
export async function generateMetadata(): Promise<Metadata> {
    return linkMetadata((await getTranslations("PrivacyExport"))("metaTitle"));
}
/** The person's data, or how long to wait: the service gives it a number of times an hour, the downloads included. */
async function readData(token: string) {
    try {
        return { person: await getManagedData(null, token) };
    } catch (error) {
        const wait = secondsToWait(error);
        if (wait === null) throw error;
        return { wait };
    }
}
async function ManagedDataPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const { data: read, refused } = await readLink(() => readData(token));
    if (!read) {
        const t = await getTranslations("ConsentManagement");
        return (
            <AccessFrame>
                <LinkUnavailable title={t("title")} description={t(refused)} />
            </AccessFrame>
        );
    }
    const { person: data, wait } = read;
    if (!data) {
        const t = await getTranslations("ConsentManagement");
        return (
            <AccessFrame>
                <AccessCard title={t("tooManyReadingsTitle")} description={t("tooManyReadings", { minutes: Math.ceil(wait / 60) })}>
                    <Link href={`/consent-management/${token}`} className={buttonVariants({ variant: "outline" })}>
                        {t("title")}
                    </Link>
                </AccessCard>
            </AccessFrame>
        );
    }
    const t = await getTranslations("PrivacyExport");
    return (
        <AccessFrame width="document">
            <article className="privacy-export flex w-full flex-col gap-6 rounded-xl bg-card p-6 text-card-foreground">
                <h1 className="type-title">{t("title", { name: data.identity.name })}</h1>
                <div className="print-hidden">
                    <PrintDataButton />
                </div>
                <DatesInReaderTimeZone />
                <PrivacyDataBlock data={data} />
            </article>
        </AccessFrame>
    );
}

export default withMessages("(auth)/consent-management/[token]/data/page", ManagedDataPage);
