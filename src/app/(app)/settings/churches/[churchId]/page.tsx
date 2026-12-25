import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PrivacyDataBlock } from "@/components/privacy-data-block";
import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { PrintDataButton } from "@/components/print-data-button";
import { getMyChurch, getOwnWhatsAppAuthorization } from "@/features/privacy/service";
import { withMessages } from "@/i18n/area-messages";
import { requireActor } from "@/lib/auth";
import { ApiError } from "@/lib/api/errors";
import { MyChurchActions } from "./church-actions";
import { OwnWhatsAppAuthorization } from "./own-whatsapp-authorization";
export async function generateMetadata() {
    return { title: (await getTranslations("MyChurches"))("title") };
}
async function MyChurchPage({ params }: { params: Promise<{ churchId: string }> }) {
    let details;
    let authorization;
    try {
        const [actor, { churchId }] = await Promise.all([requireActor(), params]);
        [details, authorization] = await Promise.all([getMyChurch(actor, churchId), getOwnWhatsAppAuthorization(actor, churchId)]);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) notFound();
        throw error;
    }
    const management = await getTranslations("ConsentManagement");
    return (
        <article className="privacy-export mx-auto flex w-full max-w-3xl flex-col gap-6">
            <h1 className="type-title">{details.data.church.name}</h1>
            <MyChurchActions details={details} />
            {!details.data.link.minor && (
                <OwnWhatsAppAuthorization
                    churchId={details.data.church.id}
                    church={details.data.church.name}
                    authorization={authorization}
                />
            )}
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

export default withMessages("(app)/settings/churches/[churchId]/page", MyChurchPage);
