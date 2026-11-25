import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AuditLogEntry, ListAuditLogsQuery } from "@/features/audit/schemas";
import type { Paginated } from "@/lib/api/pagination";
import { AuditLogTable } from "./audit-log-table";

type AuditLogViewProps = { title: string; description: string; entries: Paginated<AuditLogEntry>; query: ListAuditLogsQuery };

/** An audit log screen — the instance-level one and each Church's: heading, action filter and entries. */
export async function AuditLogView({ title, description, entries, query }: AuditLogViewProps) {
    const t = await getTranslations("AuditLog");

    return (
        <>
            <div className="flex flex-col gap-1">
                <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
                <p className="max-w-prose text-muted-foreground">{description}</p>
            </div>
            {/* Plain GET form: the filter lives in the URL (shareable, works without JavaScript) */}
            <form className="flex max-w-md gap-2" role="search">
                <Input name="action" defaultValue={query.action} placeholder={t("filterPlaceholder")} aria-label={t("filterLabel")} />
                <Button type="submit" variant="outline">
                    {t("filter")}
                </Button>
            </form>
            <AuditLogTable data={entries.data} pagination={entries.pagination} sort={query.sort} />
        </>
    );
}
