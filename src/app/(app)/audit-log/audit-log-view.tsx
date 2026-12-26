import { getTranslations } from "next-intl/server";
import { AddressSearch } from "@/components/address-search";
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
                <h1 className="type-title">{title}</h1>
                <p className="max-w-prose text-muted-foreground">{description}</p>
            </div>
            <AddressSearch param="action" label={t("filterLabel")} placeholder={t("filterPlaceholder")} submitLabel={t("filter")} />
            <AuditLogTable data={entries.data} pagination={entries.pagination} sort={query.sort} filtered={Boolean(query.action)} />
        </>
    );
}
