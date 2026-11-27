import { ArrowLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { UserAvatar } from "@/components/user-avatar";
import { listMinistryLeadersQuery } from "@/features/ministries/schemas";
import { listMinistryLeaders, resolveMinistryContext } from "@/features/ministries/service";
import { ApiError } from "@/lib/api/errors";
import { MAX_PAGE_SIZE } from "@/lib/api/pagination";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../../current-church";
import { MinistryTile } from "../ministry-appearance";
import { LeaderActions } from "./leader-actions";
import { NameLeaderDialog } from "./name-leader-dialog";

type MinistryPageProps = { params: Promise<{ church: string; ministryId: string }> };

/** The Ministry of the URL for the viewer; one out of reach (another Church's, deleted, unknown) is the 404 page. */
async function currentMinistry({ params }: MinistryPageProps) {
    const { church, ministryId } = await params;
    const context = await currentChurch(church);
    if (!can(context, "church:ministries")) notFound();
    try {
        return await resolveMinistryContext(context, ministryId);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) notFound();
        throw error;
    }
}

export async function generateMetadata(props: MinistryPageProps): Promise<Metadata> {
    const { ministry } = await currentMinistry(props);
    return { title: ministry.name };
}

/** A Ministry and its leaders: seen by everyone linked to the Church; its leaders and the Church's administrators manage them. */
export default async function MinistryPage(props: MinistryPageProps) {
    const context = await currentMinistry(props);
    const { church, ministry } = context;
    const myPersonId = context.link?.personId;
    const canManageLeaders = can(context, "ministry:manage-leaders");
    const t = await getTranslations("Ministries");
    const leaders = await listMinistryLeaders(context, ministry.id, listMinistryLeadersQuery.parse({ pageSize: MAX_PAGE_SIZE }));

    return (
        <>
            <Link
                href={`/${church.slug}/ministries`}
                prefetch={false}
                className={buttonVariants({ variant: "ghost", className: "self-start" })}>
                <ArrowLeftIcon /> {t("backToList")}
            </Link>
            <div className="flex items-start gap-4">
                <MinistryTile icon={ministry.icon} color={ministry.color} />
                <div className="flex min-w-0 flex-col gap-1">
                    <h1 className="type-title break-words">{ministry.name}</h1>
                    {context.leading && (
                        <Badge variant="secondary" className="self-start">
                            {t("youLead")}
                        </Badge>
                    )}
                    {ministry.description && <p className="max-w-prose break-words text-muted-foreground">{ministry.description}</p>}
                </div>
            </div>
            <section aria-labelledby="ministry-leaders" className="flex max-w-2xl flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-col gap-1">
                        <h2 id="ministry-leaders" className="text-lg font-semibold">
                            {t("leadersTitle")}
                        </h2>
                        <p className="text-sm text-muted-foreground">{t("leadersDescription")}</p>
                    </div>
                    {canManageLeaders && <NameLeaderDialog churchId={church.id} ministryId={ministry.id} ministryName={ministry.name} />}
                </div>
                {leaders.data.length === 0 ? (
                    <p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">{t("noLeader")}</p>
                ) : (
                    <ul aria-labelledby="ministry-leaders" className="divide-y rounded-lg border">
                        {leaders.data.map((leader) => (
                            <li key={leader.personId} className="flex items-center gap-3 px-4 py-3">
                                <UserAvatar user={{ name: leader.name, image: leader.photo }} />
                                <span className="min-w-0 flex-1 break-words">
                                    {leader.name}
                                    {leader.personId === myPersonId && <span className="ml-1 text-muted-foreground">{t("you")}</span>}
                                </span>
                                {canManageLeaders && (
                                    <LeaderActions
                                        churchId={church.id}
                                        ministryId={ministry.id}
                                        ministryName={ministry.name}
                                        leader={leader}
                                        self={leader.personId === myPersonId}
                                    />
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </section>
        </>
    );
}
