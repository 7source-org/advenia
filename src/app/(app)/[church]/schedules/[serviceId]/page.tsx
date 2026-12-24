import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listSchedulesQuery } from "@/features/schedules/schemas";
import { getUnifiedSchedule } from "@/features/schedules/service";
import { serviceParams } from "@/features/services/schemas";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../../current-church";
import { AskAssistant } from "../../ask-assistant";
import { formatServiceHours } from "../../services/format-service-hours";
import { monthOrigin } from "../month-origin";
import { UnifiedMinistryCard } from "../unified-ministry-card";
import { MinistryNames } from "./ministry-names";
import { SheetPanel } from "./sheet-panel";

export async function generateMetadata() {
    const t = await getTranslations("NoticeBoard");
    return { title: t("unifiedSchedule") };
}

type Props = {
    params: Promise<{ church: string; serviceId: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function UnifiedSchedulePage({ params, searchParams }: Props) {
    const { church, serviceId } = await params;
    const id = serviceParams.shape.serviceId.safeParse(serviceId);
    if (!id.success) notFound();
    const context = await currentChurch(church);
    if (!can(context, "church:schedules")) notFound();
    const [schedule, t, schedules, services, format, search] = await Promise.all([
        getUnifiedSchedule(context, id.data).catch((error: unknown) => {
            if (error instanceof ApiError && [403, 404].includes(error.status)) notFound();
            throw error;
        }),
        getTranslations("NoticeBoard"),
        getTranslations("Schedules"),
        getTranslations("Services"),
        getFormatter(),
        searchParams,
    ]);
    const { service, ministries, unpublished, canPrint } = schedule;
    const query = listSchedulesQuery.catch(listSchedulesQuery.parse({})).parse(search);
    const origin = monthOrigin(query, service.localDate.slice(0, 7));
    const href = `/${context.church.slug}/schedules`;

    return (
        <>
            <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={`${href}?${origin}`} prefetch={false} className={buttonVariants({ variant: "outline" })}>
                        {schedules("back")}
                    </Link>
                    <AskAssistant context={context} about={{ subject: "service", serviceId }} />
                </div>
                <div className="space-y-1">
                    <p className="text-sm font-medium text-muted-foreground">{t("unifiedSchedule")}</p>
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className="type-title break-words">{service.name}</h1>
                        {service.status === "cancelled" && <Badge variant="outline">{services("cancelled")}</Badge>}
                        {service.timeStatus === "pending" && <Badge variant="outline">{services("timePending")}</Badge>}
                    </div>
                    <p className="text-muted-foreground">
                        {format.dateTime(new Date(`${service.localDate}T00:00:00Z`), "text", { weekday: "long", timeZone: "UTC" })}
                        {" · "}
                        {formatServiceHours(format, services, service)}
                    </p>
                </div>
                {service.status === "cancelled" ? (
                    <p role="alert" className="rounded-lg bg-secondary p-3 text-secondary-foreground">
                        {schedules("cancelledScheduleNotice")}
                    </p>
                ) : (
                    service.timeStatus === "pending" && (
                        <p role="alert" className="rounded-lg bg-secondary p-3 text-secondary-foreground">
                            {schedules("timePendingScheduleNotice")}
                        </p>
                    )
                )}
                {canPrint && ministries.length > 0 && (
                    <SheetPanel path={`/api/v1/churches/${context.church.id}/schedules/${service.id}`} schedule={schedule} />
                )}
                {ministries.length > 0 ? (
                    <div className="grid items-start gap-4 md:grid-cols-2">
                        {ministries.map((ministry) => (
                            <UnifiedMinistryCard
                                key={ministry.ministryId}
                                ministry={ministry}
                                href={`${href}/${service.id}/${ministry.ministryId}?${origin}`}
                            />
                        ))}
                    </div>
                ) : (
                    <div className="space-y-2 rounded-lg border p-4">
                        <h2 className="font-semibold">{t("nothingPublished")}</h2>
                        {unpublished.length > 0 ? (
                            <>
                                <p className="text-muted-foreground">{t("notPublishedYet")}</p>
                                <MinistryNames ministries={unpublished} />
                            </>
                        ) : (
                            <p className="text-muted-foreground">{t("noMinistries")}</p>
                        )}
                    </div>
                )}
            </section>
            <WelcomePhrase subject="schedules" />
        </>
    );
}
