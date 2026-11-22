import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { cookies } from "next/headers";
import { getPreferences } from "@/features/preferences/service";
import { listSessions } from "@/features/sessions/service";
import { TIME_ZONE_COOKIE, isTimeZone, listTimeZones } from "@/i18n/time-zone";
import { getSession, requireActor } from "@/lib/auth";
import { AccountData } from "./account-data";
import { AvatarForm } from "./avatar-form";
import { ChangePasswordForm } from "./change-password-form";
import { PreferencesForm } from "./preferences-form";
import { SessionsCard } from "./sessions-card";
import { TwoFactorCard } from "./two-factor-card";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Settings");
    return { title: t("metaTitle") };
}

export default async function SettingsPage() {
    const t = await getTranslations("Settings");
    const actor = await requireActor();
    const [preferences, sessions] = await Promise.all([getPreferences(actor), listSessions(actor)]);
    const session = await getSession();
    const detected = (await cookies()).get(TIME_ZONE_COOKIE)?.value;

    return (
        <>
            <div className="flex flex-col gap-1">
                <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
                <p className="text-muted-foreground">{t("description")}</p>
            </div>
            <AvatarForm user={{ name: session!.user.name, image: session!.user.image ?? null }} />
            <PreferencesForm
                preferences={preferences}
                timeZones={listTimeZones()}
                detectedTimeZone={isTimeZone(detected) ? detected : null}
            />
            <ChangePasswordForm />
            <TwoFactorCard enabled={session!.user.twoFactorEnabled === true} />
            <SessionsCard sessions={sessions} />
            <AccountData email={session!.user.email} />
        </>
    );
}
