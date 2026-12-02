import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { listSchedulesQuery, scheduleKeySchema } from "@/features/schedules/schemas";
import { getSchedule } from "@/features/schedules/service";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../../../current-church";
import { formatServiceHours } from "../../../services/format-service-hours";
import { CoverageForm } from "../../coverage-form";

type Props = {
    params: Promise<{ church: string; serviceId: string; ministryId: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function SchedulePage({ params, searchParams }: Props) {
    const { church, ...ids } = await params;
    const key = scheduleKeySchema.safeParse(ids);
    if (!key.success) notFound();
    const context = await currentChurch(church);
    if (!can(context, "church:services")) notFound();
    const [schedule, t, services, format, search] = await Promise.all([
        getSchedule(context, key.data).catch((error: unknown) => {
            if (error instanceof ApiError && [403, 404].includes(error.status)) notFound();
            throw error;
        }),
        getTranslations("Schedules"),
        getTranslations("Services"),
        getFormatter(),
        searchParams,
    ]);
    const { service, ministry } = schedule;
    const query = listSchedulesQuery.catch(listSchedulesQuery.parse({})).parse(search);
    const back = new URLSearchParams({ month: query.month ?? service.localDate.slice(0, 7) });
    if (query.ministryId) back.set("ministryId", query.ministryId);

    return (
        <section className="space-y-4">
            <Link href={`/${church}/schedules?${back}`} prefetch={false} className={buttonVariants({ variant: "outline" })}>
                {t("back")}
            </Link>
            <div className="flex flex-wrap items-center gap-2">
                <h1 className="type-title">{ministry.name}</h1>
                <Badge variant="secondary">{t(schedule.status)}</Badge>
            </div>
            <p className="font-semibold">{service.name}</p>
            <p className="text-muted-foreground">
                {format.dateTime(new Date(`${service.localDate}T00:00:00Z`), { dateStyle: "long", timeZone: "UTC" })}
                {" · "}
                {formatServiceHours(format, services, service)}
            </p>
            <ul className="divide-y rounded-lg border">
                {schedule.positions.map((position) => (
                    <li key={position.positionId} className="space-y-2 p-4">
                        <h2 className="font-semibold">{position.name ?? t("implicitPosition")}</h2>
                        <p>{t("target", { count: position.target })}</p>
                        {schedule.canEdit && (
                            <CoverageForm
                                key={schedule.updatedAt.toISOString()}
                                churchId={context.church.id}
                                schedule={key.data}
                                position={position}
                                version={schedule.updatedAt.toISOString()}
                            />
                        )}
                    </li>
                ))}
            </ul>
        </section>
    );
}
