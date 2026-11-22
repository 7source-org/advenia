import { ArrowLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { getWebhookEndpoint, listWebhookDeliveries } from "@/features/webhooks/service";
import { ApiError } from "@/lib/api/errors";
import { requireActor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { EventLabel } from "../event-label";
import { StatusBadge } from "../webhooks-table";
import { DeliveriesTable } from "./deliveries-table";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Webhooks");
    return { title: t("deliveriesTitle") };
}

type WebhookPageProps = {
    params: Promise<{ id: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function WebhookPage({ params, searchParams }: WebhookPageProps) {
    const actor = await requireActor();
    if (!can(actor, "webhooks:manage")) notFound();

    const { id } = await params;
    const t = await getTranslations("Webhooks");
    const endpoint = await getWebhookEndpoint(actor, id).catch((error) => {
        if (error instanceof ApiError && error.status === 404) notFound();
        throw error;
    });
    const query = listWebhookDeliveriesQuery.catch(listWebhookDeliveriesQuery.parse({})).parse(await searchParams);
    const deliveries = await listWebhookDeliveries(actor, id, query);

    return (
        <>
            <div className="flex flex-col gap-3">
                <Link href="/webhooks" className={buttonVariants({ variant: "ghost", size: "sm", className: "self-start" })}>
                    <ArrowLeftIcon /> {t("back")}
                </Link>
                <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-2xl font-semibold tracking-tight break-all">{endpoint.url}</h1>
                    <StatusBadge active={endpoint.active} />
                </div>
                {endpoint.description && <p className="text-muted-foreground">{endpoint.description}</p>}
                <ul className="flex flex-col gap-1 text-sm">
                    {endpoint.events.map((type) => (
                        <li key={type}>
                            <EventLabel type={type} />
                        </li>
                    ))}
                </ul>
            </div>
            <div className="flex flex-col gap-1">
                <h2 className="text-lg font-semibold">{t("deliveriesTitle")}</h2>
                <p className="text-sm text-muted-foreground">{t("deliveriesDescription")}</p>
            </div>
            <DeliveriesTable endpointId={id} data={deliveries.data} pagination={deliveries.pagination} />
        </>
    );
}
