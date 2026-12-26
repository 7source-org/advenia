import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { DELIVERY_STATUSES, deliveryLogQuery } from "@/features/notifications/schemas";
import { deliveryLogMinistries, listDeliveryLog } from "@/features/notifications/service";
import { withMessages } from "@/i18n/area-messages";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { DeliveryLogFilters } from "./delivery-log-filters";
import { DeliveryLogTable } from "./delivery-log-table";

type DeliveryLogPageProps = {
    params: Promise<{ church: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("DeliveryLog");
    return { title: t("metaTitle") };
}

/** The screen's filters, from the URL: the period as local dates of the Church, inclusive; an invalid one is ignored. */
const filtersSchema = z.object({
    from: z.iso.date().optional().catch(undefined),
    to: z.iso.date().optional().catch(undefined),
    status: z.enum(DELIVERY_STATUSES).optional().catch(undefined),
    ministryId: z.uuid().optional().catch(undefined),
    page: z.coerce.number().int().positive().optional().catch(undefined),
    pageSize: z.coerce.number().int().positive().max(100).optional().catch(undefined),
});

/** The start of a local date in the Church's time zone, as an instant. */
const startOf = (date: string, timeZone: string) =>
    new Date(Temporal.PlainDate.from(date).toZonedDateTime({ timeZone }).epochMilliseconds).toISOString();

/** What the Church sent in the last 90 days: its administrators all, its Ministry leaders their Ministries'. */
async function DeliveryLogPage({ params, searchParams }: DeliveryLogPageProps) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:delivery-log")) notFound();

    const t = await getTranslations("DeliveryLog");
    const filters = filtersSchema.parse(await searchParams);
    const { timeZone } = context.church;
    const query = deliveryLogQuery.parse({
        page: filters.page,
        pageSize: filters.pageSize,
        status: filters.status,
        ministryId: filters.ministryId,
        from: filters.from && startOf(filters.from, timeZone),
        to: filters.to && startOf(Temporal.PlainDate.from(filters.to).add({ days: 1 }).toString(), timeZone),
    });
    const [entries, ministries] = await Promise.all([listDeliveryLog(context, query), deliveryLogMinistries(context)]);

    return (
        <>
            <div className="flex flex-col gap-1">
                <h1 className="type-title">{t("title")}</h1>
                <p className="max-w-prose text-muted-foreground">{t("description", { name: context.church.name })}</p>
            </div>
            <DeliveryLogFilters ministries={ministries} filters={filters} />
            <DeliveryLogTable
                churchId={context.church.id}
                data={entries.data}
                pagination={entries.pagination}
                filtered={Boolean(filters.from || filters.to || filters.status || filters.ministryId)}
            />
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/[church]/delivery-log/page", DeliveryLogPage);
