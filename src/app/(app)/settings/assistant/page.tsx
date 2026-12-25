import { getTranslations } from "next-intl/server";
import { AccessTable } from "@/components/assistant-settings";
import { listAssistantAccess } from "@/features/assistant/service";
import { getCurrentUser } from "@/features/users/service";
import { withMessages } from "@/i18n/area-messages";
import { paginationQuery } from "@/lib/api/pagination";
import { requireActor } from "@/lib/auth";
export async function generateMetadata() {
    return { title: (await getTranslations("Assistant"))("title") };
}
async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const actor = await requireActor();
    const query = paginationQuery.catch(paginationQuery.parse({})).parse(await searchParams);
    const [t, links, user] = await Promise.all([getTranslations("Assistant"), listAssistantAccess(actor, query), getCurrentUser(actor)]);
    return (
        <div className="flex flex-col gap-4">
            <h1 className="type-title">{t("title")}</h1>
            <AccessTable
                links={{
                    ...links,
                    data: links.data.map((link) => ({
                        ...link,
                        updatedAt: link.updatedAt.toISOString(),
                        blockedUntil: link.blockedUntil?.toISOString() ?? null,
                    })),
                }}
                unverified={user.emailVerified ? undefined : user.email}
            />
        </div>
    );
}

export default withMessages("(app)/settings/assistant/page", Page);
