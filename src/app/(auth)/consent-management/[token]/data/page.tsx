import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DatesInReaderTimeZone } from "@/components/dates-in-reader-time-zone";
import { PrivacyDataBlock } from "@/components/privacy-data-block";
import { PrintDataButton } from "@/components/print-data-button";
import { getManagedData } from "@/features/privacy/service";
import { withMessages } from "@/i18n/area-messages";
import { LinkUnavailable } from "../../../access-card";
import { AccessFrame } from "../../../access-frame";
import { linkMetadata, readLink } from "../../../link-page";
export async function generateMetadata(): Promise<Metadata> {
    return linkMetadata((await getTranslations("PrivacyExport"))("metaTitle"));
}
async function ManagedDataPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const { data, refused } = await readLink(() => getManagedData(null, token));
    if (!data) {
        const t = await getTranslations("ConsentManagement");
        return (
            <AccessFrame>
                <LinkUnavailable title={t("title")} description={t(refused)} />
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
