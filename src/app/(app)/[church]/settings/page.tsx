import type { Metadata } from "next";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listChurchExportsQuery } from "@/features/church-transfer/schemas";
import { getChurchExport, getChurchExportContents, listChurchExports } from "@/features/church-transfer/service";
import type { ChurchContext } from "@/features/churches/service";
import { getChurchWhatsAppSettings } from "@/features/whatsapp/service";
import { ChurchWhatsAppSettings } from "./church-whatsapp-settings";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { countryOptions } from "@/i18n/countries";
import { TIME_ZONE_COOKIE, isTimeZone } from "@/i18n/time-zone";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { env } from "@/lib/env";
import { getNoticeDraft } from "@/features/privacy/service";
import { RetentionMismatch } from "../retention-mismatch";
import { currentChurch } from "../current-church";
import { ChurchExports } from "./church-exports";
import { ChurchSettingsForm } from "./church-settings-form";
import { ChurchSlugForm } from "./church-slug-form";
import { ChurchConfirmationDeadlineSettings } from "./church-confirmation-deadline-settings";
import { ChurchPrivacySettings } from "./church-privacy-settings";
import { ChurchReminderSettings } from "./church-reminder-settings";

type ChurchSettingsPageProps = {
    params: Promise<{ church: string }>;
    /** `tab` opens on one of the administrators' tabs; `export` names the Church export the Export tab follows */
    searchParams: Promise<{ tab?: string | string[]; export?: string | string[] }>;
};

/** The export the URL names; one that isn't this Church's is as if none were named. */
async function followedExport(context: ChurchContext, id: string | string[] | undefined) {
    if (typeof id !== "string") return null;
    try {
        return await getChurchExport(context, id);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
    }
}

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("ChurchSettings");
    return { title: t("metaTitle") };
}

/** Church settings: kept by its Church administrators; the Instance administrator sees them and changes the slug. */
export default async function ChurchSettingsPage({ params, searchParams }: ChurchSettingsPageProps) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:settings")) notFound();
    const canEdit = can(context, "church:administer");
    const canChangeSlug = can(context.actor, "churches:manage");

    const t = await getTranslations("ChurchSettings");
    const { church } = context;
    const canExport = can(context, "church:export");
    const { tab, export: exportId } = await searchParams;
    const [draft, whatsapp, exportContents, currentExport, exports, tabs, tExport] = await Promise.all([
        canEdit ? getNoticeDraft(context) : null,
        canEdit ? getChurchWhatsAppSettings(context, { observe: false }) : null,
        canExport ? getChurchExportContents(context) : null,
        canExport ? followedExport(context, exportId) : null,
        canExport ? listChurchExports(context, listChurchExportsQuery.parse({})) : null,
        getTranslations("WhatsApp"),
        getTranslations("ChurchExport"),
    ]);
    const detected = (await cookies()).get(TIME_ZONE_COOKIE)?.value;
    // Plain data for the client forms (dates don't cross the boundary as Date)
    const settings = {
        id: church.id,
        name: church.name,
        slug: church.slug,
        country: church.country,
        timeZone: church.timeZone,
        defaultLanguage: church.defaultLanguage,
        version: church.updatedAt.toISOString(),
    };

    const general = (
        <div className="space-y-4">
            <ChurchSettingsForm
                church={settings}
                countries={countryOptions(await getLocale())}
                detectedTimeZone={isTimeZone(detected) ? detected : null}
                canEdit={canEdit}
            />
            <ChurchConfirmationDeadlineSettings
                key={`${settings.version}:${church.confirmationDeadlineDays ?? "off"}`}
                churchId={church.id}
                version={settings.version}
                initial={church.confirmationDeadlineDays}
                canEdit={canEdit}
            />
            <ChurchReminderSettings
                key={`${settings.version}:${church.reminderDays.join(",")}`}
                churchId={church.id}
                version={settings.version}
                initial={church.reminderDays}
                canEdit={canEdit}
            />
            {draft && <RetentionMismatch mismatch={draft.retentionMismatch} slug={church.slug} />}
            <ChurchPrivacySettings
                churchId={church.id}
                country={church.country}
                version={settings.version}
                contact={church.dataProtectionContact}
                requireConsent={church.requireConsent}
                retentionMonths={church.retentionMonths}
                canEdit={canEdit}
            />
            {canChangeSlug && <ChurchSlugForm church={settings} appUrl={env.NEXT_PUBLIC_APP_URL} />}
        </div>
    );

    return (
        <>
            <div className="flex flex-col gap-1">
                <h1 className="type-title">{t("title")}</h1>
                <p className="text-muted-foreground">{t("description", { name: church.name })}</p>
            </div>
            {whatsapp ? (
                // Keyed by the URL: the link of a Notification opens its export from this very page too
                <Tabs
                    key={`${String(tab)}:${currentExport?.id}`}
                    defaultValue={tab === "whatsapp" || (tab === "export" && canExport) ? tab : "general"}>
                    <TabsList aria-label={t("title")} variant="line">
                        <TabsTrigger value="general">{tabs("generalTab")}</TabsTrigger>
                        <TabsTrigger value="whatsapp">{tabs("tab")}</TabsTrigger>
                        {exportContents && <TabsTrigger value="export">{tExport("tab")}</TabsTrigger>}
                    </TabsList>
                    <TabsContent value="general">{general}</TabsContent>
                    <TabsContent value="whatsapp" keepMounted>
                        <ChurchWhatsAppSettings
                            churchId={church.id}
                            initial={{ ...whatsapp, updatedAt: whatsapp.updatedAt.toISOString() }}
                        />
                    </TabsContent>
                    {exportContents && exports && (
                        <TabsContent value="export" keepMounted>
                            <ChurchExports churchId={church.id} contents={exportContents} followed={currentExport} initial={exports} />
                        </TabsContent>
                    )}
                </Tabs>
            ) : (
                general
            )}
            <WelcomePhrase subject="administration" />
        </>
    );
}
