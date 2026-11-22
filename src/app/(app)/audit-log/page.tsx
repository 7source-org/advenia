import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listAuditLogs } from "@/features/audit/service";
import { requireActor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { AuditLogTable } from "./audit-log-table";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("AuditLog");
    return { title: t("metaTitle") };
}

type AuditLogPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function AuditLogPage({ searchParams }: AuditLogPageProps) {
    const actor = await requireActor();
    if (!can(actor, "audit:read")) notFound();

    const t = await getTranslations("AuditLog");
    // Same filters as GET /api/v1/audit-logs; invalid params fall back to the first page without filters
    const query = listAuditLogsQuery.catch(listAuditLogsQuery.parse({})).parse(await searchParams);
    const entries = await listAuditLogs(actor, query);

    return (
        <>
            <div className="flex flex-col gap-1">
                <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
                <p className="max-w-prose text-muted-foreground">{t("description")}</p>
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
