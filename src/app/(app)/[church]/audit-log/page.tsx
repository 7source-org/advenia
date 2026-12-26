import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { withMessages } from "@/i18n/area-messages";
import { can } from "@/lib/auth/permissions";
import { AuditLogView } from "../../audit-log/audit-log-view";
import { currentChurch } from "../current-church";

type ChurchAuditLogPageProps = {
    params: Promise<{ church: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("ChurchAuditLog");
    return { title: t("metaTitle") };
}

/** The Church's audit log: its Church administrators', and any Church's for the Instance administrator. */
async function ChurchAuditLogPage({ params, searchParams }: ChurchAuditLogPageProps) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:audit")) notFound();

    const t = await getTranslations("ChurchAuditLog");
    // Same filters as GET /api/v1/churches/{id}/audit-logs; invalid params fall back to the first page without filters
    const { action, ...address } = await searchParams;
    const query = listAuditLogsQuery.catch(listAuditLogsQuery.parse({})).parse({ ...address, action: action || undefined });

    return (
        <>
            <AuditLogView
                title={t("title")}
                description={t("description", { name: context.church.name })}
                entries={await listChurchAuditLogs(context, query)}
                query={query}
            />
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/[church]/audit-log/page", ChurchAuditLogPage);
