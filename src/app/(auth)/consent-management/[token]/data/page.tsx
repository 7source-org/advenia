import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PrivacyDataBlock } from "@/components/privacy-data-block";
import { PrintDataButton } from "@/app/(app)/[church]/people/person-export";
import { getManagedData } from "@/features/privacy/service";
import { ApiError } from "@/lib/api/errors";
export async function generateMetadata() {
    return {
        title: (await getTranslations("PrivacyExport"))("metaTitle"),
        robots: { index: false, follow: false },
        referrer: "no-referrer" as const,
    };
}
export default async function ManagedDataPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    let data;
    try {
        data = await getManagedData(null, token);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) notFound();
        throw error;
    }
    const t = await getTranslations("PrivacyExport");
    return (
        <article className="privacy-export mx-auto flex w-full max-w-3xl flex-col gap-6 rounded-xl bg-card p-6 text-card-foreground">
            <h1 className="type-title">{t("title", { name: data.identity.name })}</h1>
            <div className="print-hidden">
                <PrintDataButton />
            </div>
            <PrivacyDataBlock data={data} />
        </article>
    );
}
