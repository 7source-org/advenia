import { getTranslations } from "next-intl/server";
import type { MinistryContext } from "@/features/ministries/service";
import { listPositionsQuery } from "@/features/positions/schemas";
import { listPositions } from "@/features/positions/service";
import { can } from "@/lib/auth/permissions";
import { PositionDialog } from "./position-dialog";
import { PositionsTable } from "./positions-table";

type Props = { context: MinistryContext; searchParams: Record<string, string | string[] | undefined> };

export async function PositionsSection({ context, searchParams }: Props) {
    const { church, ministry } = context;
    const canManage = can(context, "ministry:manage-positions");
    const query = listPositionsQuery.catch(listPositionsQuery.parse({})).parse(searchParams);
    const [{ data, pagination }, t] = await Promise.all([listPositions(context, ministry.id, query), getTranslations("Positions")]);

    return (
        <section aria-labelledby="ministry-positions" className="flex max-w-2xl flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="ministry-positions" className="text-lg font-semibold">
                    {t("title")}
                </h2>
                {canManage && <PositionDialog churchId={church.id} ministryId={ministry.id} />}
            </div>
            <PositionsTable
                churchId={church.id}
                ministryId={ministry.id}
                canManage={canManage}
                data={data.map(({ id, name, defaultCoverage, updatedAt }) => ({
                    id,
                    name,
                    defaultCoverage,
                    version: updatedAt.toISOString(),
                }))}
                pagination={pagination}
                sort={query.sort}
            />
        </section>
    );
}
