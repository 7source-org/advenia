import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import type { MinistryContext } from "@/features/ministries/service";
import { listPositionsQuery } from "@/features/positions/schemas";
import { listPositions } from "@/features/positions/service";
import { can } from "@/lib/auth/permissions";
import { ArchivePositionButton } from "./archive-position-button";
import { PositionDialog } from "./position-dialog";

type Props = { context: MinistryContext; searchParams: Record<string, string | string[] | undefined> };

export async function PositionsSection({ context, searchParams }: Props) {
    const { church, ministry } = context;
    const canManage = can(context, "ministry:manage-positions");
    const query = listPositionsQuery.catch(listPositionsQuery.parse({})).parse({ page: searchParams.positionsPage });
    const [{ data, pagination }, t, format] = await Promise.all([
        listPositions(context, ministry.id, query),
        getTranslations("Positions"),
        getFormatter(),
    ]);
    const pageHref = (page: number) => {
        const params = new URLSearchParams({ positionsPage: String(page) });
        if (searchParams.people === "inactive") params.set("people", "inactive");
        return `/${church.slug}/ministries/${ministry.id}?${params}#ministry-positions`;
    };

    return (
        <section aria-labelledby="ministry-positions" className="flex max-w-2xl flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="ministry-positions" className="text-lg font-semibold">
                    {t("title")}
                </h2>
                {canManage && <PositionDialog churchId={church.id} ministryId={ministry.id} />}
            </div>
            {data.length > 0 ? (
                <ul aria-labelledby="ministry-positions" className="divide-y rounded-lg border">
                    {data.map(({ id, name, defaultCoverage, updatedAt }) => {
                        const version = updatedAt.toISOString();
                        return (
                            <li key={id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                                <div className="min-w-0 flex-1">
                                    <h3 className="break-words font-semibold">{name ?? t("implicit")}</h3>
                                    <p className="text-sm text-muted-foreground">
                                        {t("coverage", { count: format.number(defaultCoverage) })}
                                    </p>
                                </div>
                                {canManage && name && (
                                    <div className="flex flex-wrap gap-2">
                                        <PositionDialog
                                            churchId={church.id}
                                            ministryId={ministry.id}
                                            current={{ id, name, defaultCoverage, version }}
                                        />
                                        <ArchivePositionButton
                                            churchId={church.id}
                                            ministryId={ministry.id}
                                            id={id}
                                            name={name}
                                            version={version}
                                        />
                                    </div>
                                )}
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <p className="text-sm text-muted-foreground">{t("emptyPage")}</p>
            )}
            <div className="flex gap-2">
                {pagination.page > 1 && (
                    <Link prefetch={false} href={pageHref(pagination.page - 1)} className={buttonVariants({ variant: "outline" })}>
                        {t("previousPage")}
                    </Link>
                )}
                {pagination.page * pagination.pageSize < pagination.total && (
                    <Link prefetch={false} href={pageHref(pagination.page + 1)} className={buttonVariants({ variant: "outline" })}>
                        {t("nextPage")}
                    </Link>
                )}
            </div>
        </section>
    );
}
