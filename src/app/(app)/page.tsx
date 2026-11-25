import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { myChurchesQuery } from "@/features/churches/schemas";
import { listMyChurches } from "@/features/churches/service";
import { requireActor, requireSession } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";

/**
 * Landing after sign-in: the person's Church; else, for an Instance administrator, the Church list; else a page
 * saying they must be linked to a Church.
 */
export default async function LandingPage() {
    const actor = await requireActor();
    const [first] = (await listMyChurches(actor, myChurchesQuery.parse({ pageSize: 1 }))).data;
    if (first) redirect(`/${first.slug}`);
    if (can(actor, "churches:manage")) redirect("/churches");

    const { user } = await requireSession();
    const t = await getTranslations("Home");
    return (
        <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">{t("noChurchTitle")}</h1>
            <p className="text-muted-foreground">{t("noChurchDescription", { email: user.email })}</p>
        </div>
    );
}
