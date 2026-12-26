import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PrivacyDataBlock, UnavailabilityRecords } from "@/components/privacy-data-block";
import { PrintDataButton } from "@/components/print-data-button";
import { buttonVariants } from "@/components/ui/button";
import { exportAccountData } from "@/features/account/service";
import { withMessages } from "@/i18n/area-messages";
import { requireActor } from "@/lib/auth";
export async function generateMetadata() {
    return { title: (await getTranslations("Settings"))("dataTitle") };
}
async function AccountExportPage() {
    const data = await exportAccountData(await requireActor());
    const t = await getTranslations("Settings");
    return (
        <article className="privacy-export mx-auto flex w-full max-w-3xl flex-col gap-6">
            <div className="flex flex-col gap-3">
                <Link href="/settings" className={buttonVariants({ variant: "ghost", size: "sm", className: "print-hidden self-start" })}>
                    <ArrowLeftIcon /> {t("backToSettings")}
                </Link>
                <h1 className="type-title">{t("dataTitle")}</h1>
            </div>
            <p>{data.user.name}</p>
            <p>{data.user.email}</p>
            <div className="print-hidden">
                <PrintDataButton />
            </div>
            <section aria-labelledby="own-unavailabilities" className="space-y-3 border-t pt-6">
                <h2 id="own-unavailabilities" className="text-xl font-semibold">
                    {t("dataOwnUnavailabilities")}
                </h2>
                <p className="text-sm text-muted-foreground">{t("dataOwnUnavailabilitiesHint")}</p>
                <UnavailabilityRecords records={data.unavailabilities} />
            </section>
            {data.links.map((block) => (
                <section key={block.church.id} className="space-y-4 border-t pt-6">
                    <h2 className="text-xl font-semibold">{block.church.name}</h2>
                    <PrivacyDataBlock data={block} />
                </section>
            ))}
        </article>
    );
}

export default withMessages("(app)/settings/export/page", AccountExportPage);
