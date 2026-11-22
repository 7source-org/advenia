import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { listWebhookEndpointsQuery } from "@/features/webhooks/schemas";
import { listWebhookEndpoints } from "@/features/webhooks/service";
import { requireActor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { CreateWebhookDialog } from "./create-webhook-dialog";
import { WebhooksTable } from "./webhooks-table";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Webhooks");
    return { title: t("metaTitle") };
}

type WebhooksPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function WebhooksPage({ searchParams }: WebhooksPageProps) {
    const actor = await requireActor();
    if (!can(actor, "webhooks:manage")) notFound();

    const t = await getTranslations("Webhooks");
    const query = listWebhookEndpointsQuery.catch(listWebhookEndpointsQuery.parse({})).parse(await searchParams);
    const endpoints = await listWebhookEndpoints(actor, query);

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
                    <p className="max-w-prose text-muted-foreground">{t("description")}</p>
                </div>
                <CreateWebhookDialog />
            </div>
            <WebhooksTable data={endpoints.data} pagination={endpoints.pagination} sort={query.sort} />
        </>
    );
}
