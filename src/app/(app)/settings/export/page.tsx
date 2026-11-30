import { getTranslations } from "next-intl/server";
import { PrivacyDataBlock } from "@/components/privacy-data-block";
import { PrintDataButton } from "@/app/(app)/[church]/people/person-export";
import { exportAccountData } from "@/features/account/service";
import { requireActor } from "@/lib/auth";
export async function generateMetadata() {
    return { title: (await getTranslations("Settings"))("dataTitle") };
}
export default async function AccountExportPage() {
    const data = await exportAccountData(await requireActor());
    const t = await getTranslations("Settings");
    return (
        <article className="privacy-export mx-auto flex w-full max-w-3xl flex-col gap-6">
            <h1 className="type-title">{t("dataTitle")}</h1>
            <p>{data.user.name}</p>
            <p>{data.user.email}</p>
            <div className="print-hidden">
                <PrintDataButton />
            </div>
            {data.links.map((block) => (
                <section key={block.church.id} className="space-y-4 border-t pt-6">
                    <h2 className="text-xl font-semibold">{block.church.name}</h2>
                    <PrivacyDataBlock data={block} />
                </section>
            ))}
        </article>
    );
}
