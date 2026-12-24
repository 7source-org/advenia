import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { cookies } from "next/headers";
import { AddressTabs } from "@/components/address-tabs";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { getMyProfile } from "@/features/persons/service";
import { getPreferences } from "@/features/preferences/service";
import { listSessions } from "@/features/sessions/service";
import { churchesWhereMineHold, listMyUnavailabilities } from "@/features/unavailability/service";
import { TIME_ZONE_COOKIE, isTimeZone, listTimeZones } from "@/i18n/time-zone";
import { getSession, requireActor } from "@/lib/auth";
import { AccountData } from "./account-data";
import { ChangePasswordForm } from "./change-password-form";
import { NotificationChannelsForm } from "./notification-channels-form";
import { PreferencesForm } from "./preferences-form";
import { ProfileCard } from "./profile-card";
import { SessionsCard } from "./sessions-card";
import { TwoFactorCard } from "./two-factor-card";
import { UnavailabilityCard } from "./unavailability-card";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Settings");
    return { title: t("metaTitle") };
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
    const [t, tWhatsApp] = await Promise.all([getTranslations("Settings"), getTranslations("WhatsApp")]);
    const actor = await requireActor();
    const [preferences, sessions, profile, unavailabilities, churches] = await Promise.all([
        getPreferences(actor),
        listSessions(actor),
        getMyProfile(actor),
        // Past ones are erased daily and a person keeps a handful: the first page is all of them
        listMyUnavailabilities(actor, { page: 1, pageSize: 100 }),
        churchesWhereMineHold(actor),
    ]);
    // An e-mail change link lands back here, with Better Auth's or our error when it couldn't complete
    const { error } = await searchParams;
    const session = await getSession();
    const detected = (await cookies()).get(TIME_ZONE_COOKIE)?.value;

    return (
        <>
            <div className="flex flex-col gap-1">
                <h1 className="type-title">{t("title")}</h1>
                <p className="text-muted-foreground">{t("description")}</p>
            </div>
            <ProfileCard profile={profile} emailChangeError={typeof error === "string" ? error : null} />
            <UnavailabilityCard unavailabilities={unavailabilities.data} churches={churches.map(({ name }) => name)} />
            <AddressTabs tabs={["general", "channels"]}>
                <TabsList aria-label={t("preferencesTitle")} variant="line">
                    <TabsTrigger value="general">{tWhatsApp("generalTab")}</TabsTrigger>
                    <TabsTrigger value="channels">{tWhatsApp("channels")}</TabsTrigger>
                </TabsList>
                <TabsContent value="general" keepMounted>
                    <PreferencesForm
                        preferences={preferences}
                        timeZones={listTimeZones()}
                        detectedTimeZone={isTimeZone(detected) ? detected : null}
                    />
                </TabsContent>
                <TabsContent value="channels" keepMounted>
                    <NotificationChannelsForm
                        preferences={{
                            receiveEmail: preferences.receiveEmail ?? true,
                            receiveWhatsApp: preferences.receiveWhatsApp ?? false,
                        }}
                    />
                </TabsContent>
            </AddressTabs>
            <ChangePasswordForm />
            <TwoFactorCard enabled={session!.user.twoFactorEnabled === true} />
            <SessionsCard sessions={sessions} />
            <AccountData email={session!.user.email} />
            <WelcomePhrase subject="administration" />
        </>
    );
}
