import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "./current-church";
import { PrivacySetupCard } from "./privacy-setup-card";

type ChurchPageProps = { params: Promise<{ church: string }> };

export async function generateMetadata({ params }: ChurchPageProps): Promise<Metadata> {
    const { church } = await currentChurch((await params).church);
    return { title: church.name };
}

/** Church Home (placeholder: the personal Home and the role dashboards replace it). Its screens are in the menu. */
export default async function ChurchHomePage({ params }: ChurchPageProps) {
    const context = await currentChurch((await params).church);
    const { church } = context;
    const { user } = await requireSession();
    const t = await getTranslations("ChurchHome");

    return (
        <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-1">
                <h1 className="type-title">{church.name}</h1>
                <p className="text-muted-foreground">{t("greeting", { name: user.name })}</p>
                <p className="text-muted-foreground">{t("placeholder")}</p>
            </div>
            {can(context, "church:administer") && (
                <PrivacySetupCard
                    church={{ id: church.id, name: church.name, country: church.country, version: church.updatedAt.toISOString() }}
                    contact={church.dataProtectionContact}
                    administrator={{ name: user.name, email: user.email }}
                />
            )}
        </div>
    );
}
