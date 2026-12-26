import type { Metadata } from "next";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { AddressTabs } from "@/components/address-tabs";
import { FormSkeleton } from "@/components/form-skeleton";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listChurchExportsQuery } from "@/features/church-transfer/schemas";
import { getChurchExport, getChurchExportContents, listChurchExports } from "@/features/church-transfer/service";
import type { ChurchContext } from "@/features/churches/service";
import { getNoticeDraft } from "@/features/privacy/service";
import { getChurchWhatsAppSettings } from "@/features/whatsapp/service";
import { withMessages } from "@/i18n/area-messages";
import { countryName } from "@/i18n/countries";
import { TIME_ZONE_COOKIE, isTimeZone } from "@/i18n/time-zone";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { env } from "@/lib/env";
import { currentChurch } from "../current-church";
import { RetentionMismatch } from "../retention-mismatch";
import { ChurchConfirmationDeadlineSettings } from "./church-confirmation-deadline-settings";
import { ChurchExports } from "./church-exports";
import { ChurchPrivacySettings } from "./church-privacy-settings";
import { ChurchReminderSettings } from "./church-reminder-settings";
import { ChurchSettingsForm } from "./church-settings-form";
import { ChurchSettingsSummaries } from "./church-settings-summaries";
import { ChurchSlugForm } from "./church-slug-form";
import { ChurchWhatsAppSettings } from "./church-whatsapp-settings";
import { SettingsTabBoundary } from "./settings-tab-boundary";

type ChurchSettingsPageProps = {
    params: Promise<{ church: string }>;
    /** `export` names the Church export the Export tab follows; `tab` is read by `AddressTabs` */
    searchParams: Promise<{ export?: string | string[] }>;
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

async function WhatsAppSettingsSection({ context }: { context: ChurchContext }) {
    const whatsapp = await getChurchWhatsAppSettings(context, { observe: false });
    return <ChurchWhatsAppSettings churchId={context.church.id} initial={{ ...whatsapp, updatedAt: whatsapp.updatedAt.toISOString() }} />;
}

async function ChurchExportsSection({
    context,
    searchParams,
}: {
    context: ChurchContext;
    searchParams: Promise<{ export?: string | string[] }>;
}) {
    const { export: exportId } = await searchParams;
    const [exportContents, currentExport, exports] = await Promise.all([
        getChurchExportContents(context),
        followedExport(context, exportId),
        listChurchExports(context, listChurchExportsQuery.parse({})),
    ]);
    return <ChurchExports churchId={context.church.id} contents={exportContents} followed={currentExport} initial={exports} />;
}

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("ChurchSettings");
    return { title: t("metaTitle") };
}

/** Church settings: kept by its Church administrators; the Instance administrator sees summaries and changes the slug. */
async function ChurchSettingsPage({ params, searchParams }: ChurchSettingsPageProps) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:settings")) notFound();
    const canEdit = can(context, "church:administer");
    const canChangeSlug = can(context.actor, "churches:manage");
    const canExport = can(context, "church:export");

    const { church } = context;
    // General never waits for the WhatsApp or Export tabs: those stream in their own Suspense boundaries
    const [draft, locale, t, tabs, tExport, cookieStore] = await Promise.all([
        canEdit ? getNoticeDraft(context) : null,
        getLocale(),
        getTranslations("ChurchSettings"),
        getTranslations("WhatsApp"),
        getTranslations("ChurchExport"),
        cookies(),
    ]);
    const detected = cookieStore.get(TIME_ZONE_COOKIE)?.value;
    // Plain data for the client forms (dates don't cross the boundary as Date)
    const settings = {
        id: church.id,
        name: church.name,
        slug: church.slug,
        country: church.country,
        countryName: countryName(church.country, locale),
        timeZone: church.timeZone,
        defaultLanguage: church.defaultLanguage,
        version: church.updatedAt.toISOString(),
    };

    const general = (
        <div className="space-y-4">
            {canEdit ? (
                <>
                    <ChurchSettingsForm church={settings} detectedTimeZone={isTimeZone(detected) ? detected : null} />
                    <ChurchConfirmationDeadlineSettings
                        churchId={church.id}
                        version={settings.version}
                        initial={church.confirmationDeadlineDays}
                    />
                    <ChurchReminderSettings churchId={church.id} version={settings.version} initial={church.reminderDays} />
                    {draft && <RetentionMismatch mismatch={draft.retentionMismatch} slug={church.slug} />}
                    <ChurchPrivacySettings
                        churchId={church.id}
                        country={church.country}
                        version={settings.version}
                        contact={church.dataProtectionContact}
                        requireConsent={church.requireConsent}
                        retentionMonths={church.retentionMonths}
                    />
                </>
            ) : (
                <ChurchSettingsSummaries
                    church={settings}
                    confirmationDeadlineDays={church.confirmationDeadlineDays}
                    reminderDays={church.reminderDays}
                    contact={church.dataProtectionContact}
                    requireConsent={church.requireConsent}
                    retentionMonths={church.retentionMonths}
                />
            )}
            {canChangeSlug && <ChurchSlugForm church={settings} appUrl={env.NEXT_PUBLIC_APP_URL} />}
        </div>
    );

    return (
        <>
            <div className="flex flex-col gap-1">
                <h1 className="type-title">{t("title")}</h1>
                <p className="text-muted-foreground">{t("description", { name: church.name })}</p>
            </div>
            {canEdit ? (
                <AddressTabs tabs={["general", "whatsapp", ...(canExport ? ["export"] : [])]}>
                    <TabsList aria-label={t("title")} variant="line">
                        <TabsTrigger value="general">{tabs("generalTab")}</TabsTrigger>
                        <TabsTrigger value="whatsapp">{tabs("tab")}</TabsTrigger>
                        {canExport && <TabsTrigger value="export">{tExport("tab")}</TabsTrigger>}
                    </TabsList>
                    <TabsContent value="general" keepMounted>
                        {general}
                    </TabsContent>
                    <TabsContent value="whatsapp" keepMounted>
                        <SettingsTabBoundary>
                            <Suspense
                                fallback={
                                    <div className="max-w-xl">
                                        <FormSkeleton fields={2} />
                                    </div>
                                }>
                                <WhatsAppSettingsSection context={context} />
                            </Suspense>
                        </SettingsTabBoundary>
                    </TabsContent>
                    {canExport && (
                        <TabsContent value="export" keepMounted>
                            <SettingsTabBoundary>
                                <Suspense
                                    fallback={
                                        <div className="max-w-3xl">
                                            <FormSkeleton fields={3} />
                                        </div>
                                    }>
                                    <ChurchExportsSection context={context} searchParams={searchParams} />
                                </Suspense>
                            </SettingsTabBoundary>
                        </TabsContent>
                    )}
                </AddressTabs>
            ) : (
                general
            )}
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/[church]/settings/page", ChurchSettingsPage);
