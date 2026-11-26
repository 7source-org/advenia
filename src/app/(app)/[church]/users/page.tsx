import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listChurchLoginsQuery } from "@/features/churches/schemas";
import { listChurchLogins } from "@/features/churches/service";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { ChurchLoginsTable } from "./church-logins-table";
import { InviteToChurchDialog } from "./invite-to-church-dialog";

type ChurchLoginsPageProps = {
    params: Promise<{ church: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("ChurchLogins");
    return { title: t("metaTitle") };
}

/** Who has access to the Church: its administrators run it; the Instance administrator sees it and names administrators. */
export default async function ChurchLoginsPage({ params, searchParams }: ChurchLoginsPageProps) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:logins")) notFound();

    const t = await getTranslations("ChurchLogins");
    // Same service as GET /api/v1/churches/{id}/users; invalid params fall back to page 1
    const query = listChurchLoginsQuery.catch(listChurchLoginsQuery.parse({})).parse(await searchParams);
    const logins = await listChurchLogins(context, query);
    const canAdminister = can(context, "church:administer");

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
                    <p className="text-muted-foreground">{t("description", { name: context.church.name })}</p>
                </div>
                {canAdminister && <InviteToChurchDialog churchId={context.church.id} />}
            </div>
            <form role="search" className="flex max-w-md gap-2">
                <Input
                    name="search"
                    type="search"
                    defaultValue={query.search}
                    placeholder={t("searchPlaceholder")}
                    aria-label={t("search")}
                />
                <Button type="submit" variant="outline">
                    {t("searchSubmit")}
                </Button>
            </form>
            <ChurchLoginsTable
                churchId={context.church.id}
                data={logins.data.map((login) => ({ ...login, updatedAt: login.updatedAt.toISOString() }))}
                pagination={logins.pagination}
                sort={query.sort}
                currentUserId={context.actor.userId}
                canNameAdministrators={can(context, "church:administrators")}
                canAdminister={canAdminister}
            />
        </>
    );
}
