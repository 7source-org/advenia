import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { requireSession } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "./current-church";

type ChurchPageProps = { params: Promise<{ church: string }> };

export async function generateMetadata({ params }: ChurchPageProps): Promise<Metadata> {
    const { church } = await currentChurch((await params).church);
    return { title: church.name };
}

/** Church Home (placeholder: the personal Home and the role dashboards replace it). */
export default async function ChurchHomePage({ params }: ChurchPageProps) {
    const context = await currentChurch((await params).church);
    const { church } = context;
    const { user } = await requireSession();
    // Until the Church gets its own menu, its settings are reached from here
    const showSettings = can(context, "church:administer") || can(context.actor, "churches:manage");
    const t = await getTranslations("ChurchHome");

    return (
        <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">{church.name}</h1>
            <p className="text-muted-foreground">{t("greeting", { name: user.name })}</p>
            <p className="text-muted-foreground">{t("placeholder")}</p>
            {showSettings && (
                <Link href={`/${church.slug}/settings`} className={buttonVariants({ variant: "outline", className: "mt-4 self-start" })}>
                    {t("settings")}
                </Link>
            )}
        </div>
    );
}
