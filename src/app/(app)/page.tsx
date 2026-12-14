import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { landingChurch } from "@/features/churches/service";
import { requireActor, requireSession } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";

/**
 * Landing after sign-in: the person's last-used Church (or their first by name); else, for an Instance administrator, the Church list; else a page
 * saying they must be linked to a Church.
 */
export default async function LandingPage() {
    const actor = await requireActor();
    const church = await landingChurch(actor);
    if (church) redirect(`/${church.slug}`);
    if (can(actor, "churches:manage")) redirect("/churches");

    const { user } = await requireSession();
    const t = await getTranslations("Home");
    return (
        <>
            <div className="flex flex-col gap-1">
                <h1 className="type-title">{t("noChurchTitle")}</h1>
                <p className="text-muted-foreground">{t("noChurchDescription", { email: user.email })}</p>
            </div>
            <WelcomePhrase subject="home" />
        </>
    );
}
