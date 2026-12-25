import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AddressTabs } from "@/components/address-tabs";
import { buttonVariants } from "@/components/ui/button";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { getEvolutionSettings, getMetaSettings, listMetaTemplates } from "@/features/whatsapp/service";
import { withMessages } from "@/i18n/area-messages";
import { requireActor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { EvolutionSettingsForm } from "./evolution-settings-form";
import { MetaSettingsForm } from "./meta-settings-form";
import { MetaTemplatesTable } from "./meta-templates-table";

export async function generateMetadata() {
    const t = await getTranslations("WhatsApp");
    return { title: t("instanceTitle") };
}

async function InstanceWhatsAppSettings() {
    const actor = await requireActor();
    if (!can(actor, "instance:manage-whatsapp")) notFound();
    const [evolution, meta, templates, t] = await Promise.all([
        getEvolutionSettings(actor),
        getMetaSettings(actor),
        listMetaTemplates(actor),
        getTranslations("WhatsApp"),
    ]);
    return (
        <>
            <div className="space-y-4">
                <Link href="/churches" className={buttonVariants({ variant: "outline" })}>
                    {t("backToChurches")}
                </Link>
                <h1 className="type-title">{t("instanceTitle")}</h1>
                <AddressTabs tabs={["evolution", "meta"]}>
                    <TabsList aria-label={t("instanceTitle")} variant="line">
                        <TabsTrigger value="evolution">{t("evolution")}</TabsTrigger>
                        <TabsTrigger value="meta">{t("meta")}</TabsTrigger>
                    </TabsList>
                    {/* Both stay: what is typed in one is there when the person comes back */}
                    <TabsContent value="evolution" keepMounted>
                        <EvolutionSettingsForm initial={{ ...evolution, updatedAt: evolution.updatedAt.toISOString() }} />
                    </TabsContent>
                    <TabsContent value="meta" keepMounted className="space-y-4">
                        <MetaSettingsForm
                            initial={{
                                ...meta,
                                incidentAt: meta.incidentAt?.toISOString() ?? null,
                                updatedAt: meta.updatedAt.toISOString(),
                            }}
                        />
                        <MetaTemplatesTable
                            key={meta.updatedAt.toISOString()}
                            catalogue={templates}
                            needsCredentials={!templates.canSubmit}
                        />
                    </TabsContent>
                </AddressTabs>
            </div>
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/churches/whatsapp-settings/page", InstanceWhatsAppSettings);
