import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listAuditLogs } from "@/features/audit/service";
import { withMessages } from "@/i18n/area-messages";
import { requireActor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { AuditLogView } from "./audit-log-view";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("AuditLog");
    return { title: t("metaTitle") };
}

type AuditLogPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** The instance-level audit log (Instance administrator): what happens inside a Church is in that Church's. */
async function AuditLogPage({ searchParams }: AuditLogPageProps) {
    const actor = await requireActor();
    if (!can(actor, "audit:read")) notFound();

    const t = await getTranslations("AuditLog");
    // Same filters as GET /api/v1/audit-logs; invalid params fall back to the first page without filters
    const { action, ...address } = await searchParams;
    const query = listAuditLogsQuery.catch(listAuditLogsQuery.parse({})).parse({ ...address, action: action || undefined });

    return (
        <>
            <AuditLogView title={t("title")} description={t("description")} entries={await listAuditLogs(actor, query)} query={query} />
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/audit-log/page", AuditLogPage);
