import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PrivacyDataBlock } from "@/components/privacy-data-block";
import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { PrintDataButton } from "@/app/(app)/[church]/people/person-export";
import { getMyChurch } from "@/features/privacy/service";
import { requireActor } from "@/lib/auth";
import { ApiError } from "@/lib/api/errors";
import { MyChurchActions } from "./church-actions";
export async function generateMetadata() {
    return { title: (await getTranslations("MyChurches"))("title") };
}
export default async function MyChurchPage({ params }: { params: Promise<{ churchId: string }> }) {
    let details;
    try {
        details = await getMyChurch(await requireActor(), (await params).churchId);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) notFound();
        throw error;
    }
    const management = await getTranslations("ConsentManagement");
    return (
        <article className="privacy-export mx-auto flex w-full max-w-3xl flex-col gap-6">
            <h1 className="type-title">{details.data.church.name}</h1>
            <MyChurchActions details={details} />
            {details.consentedNotice && (
                <section className="space-y-3">
                    <h2 className="text-lg font-semibold">{management("consentedNotice")}</h2>
                    <PrivacyNoticeView notice={details.consentedNotice} />
                </section>
            )}
            {details.notice && (
                <section className="space-y-3">
                    <h2 className="text-lg font-semibold">{management("currentNotice")}</h2>
                    <PrivacyNoticeView notice={details.notice} />
                </section>
            )}
            <div className="print-hidden">
                <PrintDataButton />
            </div>
            <PrivacyDataBlock data={details.data} />
        </article>
    );
}
