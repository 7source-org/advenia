import { getTranslations } from "next-intl/server";
import { withMessages } from "@/i18n/area-messages";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "./current-church";
import { NameMyselfButton } from "./name-myself-button";

type ChurchLayoutProps = { children: React.ReactNode; params: Promise<{ church: string }> };

/** Every page of a Church. An Instance administrator who doesn't run it sees it read-only, and is told so. */
async function ChurchLayout({ children, params }: ChurchLayoutProps) {
    const context = await currentChurch((await params).church);
    const readOnly = can(context.actor, "churches:manage") && !can(context, "church:administer");
    const t = await getTranslations("ChurchBanner");

    return (
        <>
            {readOnly && (
                // The design system's Banner (informative: surface-inverse): a full-width strip atop every screen of the Church
                <aside
                    aria-label={t("label")}
                    className="-mx-4 -mt-4 sm:-mx-6 sm:-mt-6 flex flex-wrap items-center gap-3 bg-inverse px-5 py-3 text-base text-inverse-foreground">
                    <p>{t("readOnly", { name: context.church.name })}</p>
                    {/* Deactivated Churches too: naming someone (themselves) before reactivating is how one is rescued */}
                    <NameMyselfButton churchId={context.church.id} />
                </aside>
            )}
            {children}
        </>
    );
}

export default withMessages("(app)/[church]/layout", ChurchLayout);
