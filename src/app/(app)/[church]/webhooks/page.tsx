import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listWebhookEndpointsQuery } from "@/features/webhooks/schemas";
import { listWebhookEndpoints } from "@/features/webhooks/service";
import { withMessages } from "@/i18n/area-messages";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { CreateWebhookDialog } from "./create-webhook-dialog";
import { WebhooksTable } from "./webhooks-table";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Webhooks");
    return { title: t("metaTitle") };
}

type WebhooksPageProps = {
    params: Promise<{ church: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** The Church's webhook endpoints: kept by its Church administrators, read-only for the Instance administrator. */
async function WebhooksPage({ params, searchParams }: WebhooksPageProps) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:webhooks")) notFound();
    const canManage = can(context, "church:administer");

    const t = await getTranslations("Webhooks");
    // Same filters as GET /api/v1/churches/{id}/webhooks; invalid params fall back to the first page
    const query = listWebhookEndpointsQuery.catch(listWebhookEndpointsQuery.parse({})).parse(await searchParams);
    const endpoints = await listWebhookEndpoints(context, query);
    const { church } = context;

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h1 className="type-title">{t("title")}</h1>
                    <p className="max-w-prose text-muted-foreground">{t("description", { name: church.name })}</p>
                </div>
                {canManage && <CreateWebhookDialog churchId={church.id} />}
            </div>
            <WebhooksTable
                church={{ id: church.id, slug: church.slug }}
                canManage={canManage}
                data={endpoints.data.map((endpoint) => ({ ...endpoint, updatedAt: endpoint.updatedAt.toISOString() }))}
                pagination={endpoints.pagination}
                sort={query.sort}
            />
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/[church]/webhooks/page", WebhooksPage);
