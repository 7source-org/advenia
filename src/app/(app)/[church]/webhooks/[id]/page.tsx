import { ArrowLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { getWebhookEndpoint, listWebhookDeliveries } from "@/features/webhooks/service";
import { withMessages } from "@/i18n/area-messages";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../../current-church";
import { EventLabel } from "../event-label";
import { StatusBadge } from "../webhooks-table";
import { toDeliveryRow } from "./delivery-row";
import { DeliveriesTable } from "./deliveries-table";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Webhooks");
    return { title: t("deliveriesTitle") };
}

type WebhookPageProps = {
    params: Promise<{ church: string; id: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

async function WebhookPage({ params, searchParams }: WebhookPageProps) {
    const { church: slug, id } = await params;
    const context = await currentChurch(slug);
    if (!can(context, "church:webhooks")) notFound();

    const query = listWebhookDeliveriesQuery.catch(listWebhookDeliveriesQuery.parse({})).parse(await searchParams);
    const [t, endpoint, deliveries] = await Promise.all([
        getTranslations("Webhooks"),
        getWebhookEndpoint(context, id),
        listWebhookDeliveries(context, id, query),
    ]).catch((error) => {
        if (error instanceof ApiError && error.status === 404) notFound();
        throw error;
    });

    return (
        <>
            <div className="flex flex-col gap-3">
                <Link
                    href={`/${slug}/webhooks`}
                    prefetch={false}
                    className={buttonVariants({ variant: "ghost", size: "sm", className: "self-start" })}>
                    <ArrowLeftIcon /> {t("back")}
                </Link>
                <div className="flex flex-wrap items-center gap-2">
                    <h1 translate="no" className="type-title break-all">
                        {endpoint.url}
                    </h1>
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
            <DeliveriesTable
                churchId={context.church.id}
                canManage={can(context, "church:administer")}
                endpointId={id}
                data={deliveries.data.map(toDeliveryRow)}
                pagination={deliveries.pagination}
            />
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/[church]/webhooks/[id]/page", WebhookPage);
