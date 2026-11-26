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
    const t = await getTranslations("ChurchHome");
    // Until the Church gets its own menu, its screens are reached from here
    const links = [
        { href: `/${church.slug}/settings`, label: t("settings"), show: can(context, "church:settings") },
        { href: `/${church.slug}/users`, label: t("logins"), show: can(context, "church:logins") },
        { href: `/${church.slug}/audit-log`, label: t("auditLog"), show: can(context, "church:audit") },
        { href: `/${church.slug}/webhooks`, label: t("webhooks"), show: can(context, "church:administer") },
    ].filter((link) => link.show);

    return (
        <div className="flex flex-col gap-1">
            <h1 className="type-title">{church.name}</h1>
            <p className="text-muted-foreground">{t("greeting", { name: user.name })}</p>
            <p className="text-muted-foreground">{t("placeholder")}</p>
            {links.length > 0 && (
                <nav aria-label={t("churchLinks")} className="mt-4 flex flex-wrap gap-2">
                    {links.map((link) => (
                        <Link key={link.href} href={link.href} className={buttonVariants({ variant: "outline" })}>
                            {link.label}
                        </Link>
                    ))}
                </nav>
            )}
        </div>
    );
}
