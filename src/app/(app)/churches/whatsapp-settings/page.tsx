import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { getEvolutionSettings } from "@/features/whatsapp/service";
import { requireActor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { EvolutionSettingsForm } from "./evolution-settings-form";

export async function generateMetadata() {
    const t = await getTranslations("WhatsApp");
    return { title: t("instanceTitle") };
}

export default async function InstanceWhatsAppSettings() {
    const actor = await requireActor();
    if (!can(actor, "instance:manage-whatsapp")) notFound();
    const settings = await getEvolutionSettings(actor);
    const t = await getTranslations("WhatsApp");
    return (
        <div className="space-y-4">
            <Link href="/churches" className={buttonVariants({ variant: "outline" })}>
                {t("backToChurches")}
            </Link>
            <h1 className="type-title">{t("instanceTitle")}</h1>
            <EvolutionSettingsForm initial={{ ...settings, updatedAt: settings.updatedAt.toISOString() }} />
        </div>
    );
}
