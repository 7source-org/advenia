import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/auth";
import { currentChurch } from "./current-church";

type ChurchPageProps = { params: Promise<{ church: string }> };

export async function generateMetadata({ params }: ChurchPageProps): Promise<Metadata> {
    const { church } = await currentChurch((await params).church);
    return { title: church.name };
}

/** Church Home (placeholder: the personal Home and the role dashboards replace it). Its screens are in the menu. */
export default async function ChurchHomePage({ params }: ChurchPageProps) {
    const { church } = await currentChurch((await params).church);
    const { user } = await requireSession();
    const t = await getTranslations("ChurchHome");

    return (
        <div className="flex flex-col gap-1">
            <h1 className="type-title">{church.name}</h1>
            <p className="text-muted-foreground">{t("greeting", { name: user.name })}</p>
            <p className="text-muted-foreground">{t("placeholder")}</p>
        </div>
    );
}
