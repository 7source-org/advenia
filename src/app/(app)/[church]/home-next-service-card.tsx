import { Temporal } from "@js-temporal/polyfill";
import { CheckIcon, ClockIcon } from "lucide-react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { HomeNextService } from "@/features/home/schemas";
import { MinistryTile } from "./ministries/ministry-appearance";
import { formatServiceHours } from "./services/format-service-hours";

function relativeEyebrow(t: Awaited<ReturnType<typeof getTranslations<"ChurchHome">>>, service: HomeNextService["service"]): string {
    if (service.hasStarted) return t("nextServiceEyebrowInProgress");
    const today = Temporal.Now.plainDateISO(service.timeZone);
    const days = today.until(Temporal.PlainDate.from(service.localDate), { largestUnit: "days" }).days;
    if (days < 0) return t("nextServiceEyebrow");
    if (days === 0) return t("nextServiceEyebrowToday");
    if (days === 1) return t("nextServiceEyebrowTomorrow");
    return t("nextServiceEyebrowInDays", { count: days });
}

/**
 * Variant C two-tone split Next Service card: solid `primary` header band paired with seamless `bg-card` body listing
 * Published Schedules grouped by Ministry (`nameKey ASC`), preserving the same two-tone shell for both empty states.
 * "View schedules" opens the Service's Unified Schedule; with nothing published at it yet, that page is only for those
 * who may print (`canPrint`), and everyone else goes to the month's Schedules.
 */
export async function HomeNextServiceCard({
    churchSlug,
    nextService,
    canPrint,
}: {
    churchSlug: string;
    nextService: HomeNextService | null;
    canPrint: boolean;
}) {
    const [t, schedules, services, format] = await Promise.all([
        getTranslations("ChurchHome"),
        getTranslations("Schedules"),
        getTranslations("Services"),
        getFormatter(),
    ]);

    return (
        <section aria-labelledby="home-next-service" className="overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-primary px-6 py-4 text-primary-foreground">
                {nextService ? (
                    <>
                        <div className="min-w-0 space-y-0.5">
                            <p className="text-xs font-semibold tracking-wider uppercase text-primary-foreground">
                                {relativeEyebrow(t, nextService.service)}
                            </p>
                            <div className="flex flex-wrap items-center gap-2">
                                <h2 id="home-next-service" className="text-xl font-semibold">
                                    {nextService.service.name}
                                </h2>
                                {nextService.service.timeStatus === "pending" && (
                                    <Badge variant="secondary">{services("timePending")}</Badge>
                                )}
                            </div>
                            <p className="text-sm text-primary-foreground">
                                {format.dateTime(new Date(`${nextService.service.localDate}T00:00:00Z`), {
                                    dateStyle: "full",
                                    timeZone: "UTC",
                                })}
                                {" · "}
                                {formatServiceHours(format, services, nextService.service)}
                            </p>
                        </div>
                        <Link
                            href={
                                canPrint || nextService.ministries.length > 0
                                    ? `/${churchSlug}/schedules/${nextService.service.id}`
                                    : `/${churchSlug}/schedules`
                            }
                            prefetch={false}
                            className={buttonVariants({ variant: "secondary", size: "sm" })}>
                            {t("nextServiceViewSchedules")}
                        </Link>
                    </>
                ) : (
                    <div className="space-y-0.5">
                        <p className="text-xs font-semibold tracking-wider uppercase text-primary-foreground">{t("nextServiceEyebrow")}</p>
                        <h2 id="home-next-service" className="text-xl font-semibold">
                            {t("nextServiceNoneTitle")}
                        </h2>
                    </div>
                )}
            </div>

            {nextService ? (
                nextService.ministries.length === 0 ? (
                    <p className="px-6 py-5 text-sm text-muted-foreground">{t("nextServiceNoPublishedSchedules")}</p>
                ) : (
                    <ul className="divide-y">
                        {nextService.ministries.map((item) => (
                            <li
                                key={item.ministry.id}
                                className="flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
                                <Link
                                    href={`/${churchSlug}/schedules/${nextService.service.id}/${item.ministry.id}`}
                                    prefetch={false}
                                    className="flex shrink-0 items-center gap-2.5 font-semibold underline-offset-4 hover:underline sm:w-48">
                                    <MinistryTile icon={item.ministry.icon} color={item.ministry.color} size="sm" />
                                    <span className="truncate">{item.ministry.name}</span>
                                </Link>
                                <ul className="flex flex-1 flex-wrap gap-1.5">
                                    {item.assignments.map((assignment) => (
                                        <li
                                            key={assignment.id}
                                            className="inline-flex items-center gap-1.5 rounded-full border bg-background px-3 py-1 text-xs">
                                            {assignment.person ? (
                                                <span className="font-medium text-foreground">{assignment.person.name}</span>
                                            ) : (
                                                <span className="italic text-muted-foreground">
                                                    {assignment.awaitingConsent ? schedules("awaitingConsent") : schedules("removedPerson")}
                                                </span>
                                            )}
                                            {assignment.positionName && (
                                                <span className="text-muted-foreground">
                                                    {t("nextServicePosition", { position: assignment.positionName })}
                                                </span>
                                            )}
                                            {assignment.status === "confirmed" ? (
                                                <span
                                                    className="inline-flex items-center text-primary"
                                                    title={schedules("assignmentConfirmed")}>
                                                    <CheckIcon className="size-3.5" aria-hidden="true" />
                                                    <span className="sr-only">{schedules("assignmentConfirmed")}</span>
                                                </span>
                                            ) : (
                                                <span
                                                    className="inline-flex items-center text-muted-foreground"
                                                    title={schedules("assignmentPending")}>
                                                    <ClockIcon className="size-3.5" aria-hidden="true" />
                                                    <span className="sr-only">{schedules("assignmentPending")}</span>
                                                </span>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            </li>
                        ))}
                    </ul>
                )
            ) : (
                <p className="px-6 py-5 text-sm text-muted-foreground">{t("nextServiceNoneDescription")}</p>
            )}
        </section>
    );
}
