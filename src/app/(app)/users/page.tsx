import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listUsersQuery } from "@/features/users/schemas";
import { listUsers } from "@/features/users/service";
import { withMessages } from "@/i18n/area-messages";
import { requireActor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { InviteUserDialog } from "./invite-user-dialog";
import { toUserRow } from "./user-row";
import { UsersTable } from "./users-table";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Users");
    return { title: t("metaTitle") };
}

/** The search is a name or an e-mail: it is never read from the address (`POST /api/v1/users/search` has it). */
const addressQuery = listUsersQuery.omit({ search: true });

type UsersPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function UsersPage({ searchParams }: UsersPageProps) {
    const actor = await requireActor();
    // Without permission the page doesn't exist for this user (the service would refuse anyway)
    if (!can(actor, "users:read")) notFound();

    const t = await getTranslations("Users");
    // Same service as GET /api/v1/users — the screen and the API never diverge. Invalid params fall back to page 1.
    const query = addressQuery.catch(addressQuery.parse({})).parse(await searchParams);
    const users = await listUsers(actor, query);
    const canManage = can(actor, "users:manage");

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h1 className="type-title">{t("title")}</h1>
                    <p className="text-muted-foreground">{t("description")}</p>
                </div>
                {canManage && <InviteUserDialog />}
            </div>
            <UsersTable
                data={users.data.map(toUserRow)}
                pagination={users.pagination}
                currentUserId={actor.userId}
                sort={query.sort}
                canManage={canManage}
            />
            <WelcomePhrase subject="people" />
        </>
    );
}

export default withMessages("(app)/users/page", UsersPage);
