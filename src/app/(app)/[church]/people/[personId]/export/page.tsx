import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PrivacyDataBlock } from "@/components/privacy-data-block";
import { exportPersonData } from "@/features/privacy/service";
import { can } from "@/lib/auth/permissions";
import { ApiError } from "@/lib/api/errors";
import { currentChurch } from "../../../current-church";
import { PrintDataButton } from "@/components/print-data-button";
import { withMessages } from "@/i18n/area-messages";
import { PersonExport } from "../../person-export";

export async function generateMetadata() {
    return { title: (await getTranslations("PrivacyExport"))("metaTitle") };
}
async function PersonDataPage({ params }: { params: Promise<{ church: string; personId: string }> }) {
    const { church, personId } = await params;
    const context = await currentChurch(church);
    if (!can(context, "church:people-notes")) notFound();
    let data;
    try {
        data = await exportPersonData(context, personId);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) notFound();
        throw error;
    }
    const t = await getTranslations("PrivacyExport");
    return (
        <article className="privacy-export mx-auto flex w-full max-w-3xl flex-col gap-6 rounded-xl bg-card p-6 text-card-foreground">
            <div>
                <h1 className="type-title">{t("title", { name: data.identity.name })}</h1>
                <p className="mt-2 text-muted-foreground">{t("description", { church: data.church.name })}</p>
            </div>
            <div className="print-hidden flex flex-wrap gap-2">
                <PersonExport churchId={context.church.id} personId={personId} showPrintView={false} />
                <PrintDataButton />
            </div>
            <PrivacyDataBlock data={data} />
        </article>
    );
}

export default withMessages("(app)/[church]/people/[personId]/export/page", PersonDataPage);
