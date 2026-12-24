import { getTranslations } from "next-intl/server";
import { listMinistryLeadersQuery } from "@/features/ministries/schemas";
import { type MinistryContext, listMinistryLeaders } from "@/features/ministries/service";
import { pageOrLast } from "@/lib/api/pagination";
import { can } from "@/lib/auth/permissions";
import { LeadersList } from "./leaders-list";
import { toLeaderRow } from "./ministry-page-rows";
import { PersonPickerDialog } from "./person-picker-dialog";

type Props = { context: MinistryContext; searchParams: Record<string, string | string[] | undefined> };

const TITLE = "ministry-leaders";

/** The Ministry's leaders, a page at a time (`?leadersPage=`): names and photos, for everyone linked to the Church. */
export async function LeadersSection({ context, searchParams }: Props) {
    const { church, ministry } = context;
    const canManage = can(context, "ministry:manage-leaders");
    const query = listMinistryLeadersQuery.catch(listMinistryLeadersQuery.parse({})).parse({ page: searchParams.leadersPage });
    const [leaders, t] = await Promise.all([
        pageOrLast((asked) => listMinistryLeaders(context, ministry.id, asked), query),
        getTranslations("Ministries"),
    ]);
    const ids = { churchId: church.id, ministryId: ministry.id, ministryName: ministry.name };

    return (
        <section aria-labelledby={TITLE} className="flex max-w-2xl flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col gap-1">
                    <h2 id={TITLE} className="scroll-mt-4 text-lg font-semibold">
                        {t("leadersTitle")}
                    </h2>
                    <p className="text-sm text-muted-foreground">{t("leadersDescription")}</p>
                </div>
                {canManage && <PersonPickerDialog kind="leader" {...ids} />}
            </div>
            <LeadersList
                {...ids}
                titleId={TITLE}
                rows={leaders.data.map((leader) => toLeaderRow(leader, context.link?.personId))}
                pagination={leaders.pagination}
                canManage={canManage}
            />
        </section>
    );
}
