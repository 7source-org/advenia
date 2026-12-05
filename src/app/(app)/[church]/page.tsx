import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { OwnConsentActions } from "@/components/privacy/own-consent-actions";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { noticePublished, getOwnConsentPrompt } from "@/features/privacy/service";
import { myAssignmentsQuery } from "@/features/schedules/schemas";
import { listMyAssignments } from "@/features/schedules/service";
import { MyConflictList } from "./schedules/conflict-list";
import { requireSession } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "./current-church";
import { PrivacySetupCard } from "./privacy-setup-card";
import { AssignmentResponseActions } from "./schedules/assignment-response-actions";
import { formatServiceHours } from "./services/format-service-hours";

type ChurchPageProps = {
    params: Promise<{ church: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: ChurchPageProps): Promise<Metadata> {
    const { church } = await currentChurch((await params).church);
    return { title: church.name };
}

/** Church Home: upcoming published Assignments for the signed-in Person, plus consent prompt and admin privacy setup. */
export default async function ChurchHomePage({ params, searchParams }: ChurchPageProps) {
    const context = await currentChurch((await params).church);
    const { church } = context;
    const { user } = await requireSession();
    const rawSearch = await searchParams;
    const query = myAssignmentsQuery.catch(myAssignmentsQuery.parse({})).parse(rawSearch);
    const [t, schedules, services, consent, format, showPrivacySetup, consentPrompt, upcoming] = await Promise.all([
        getTranslations("ChurchHome"),
        getTranslations("Schedules"),
        getTranslations("Services"),
        getTranslations("Consent"),
        getFormatter(),
        can(context, "church:administer") ? noticePublished(context).then((published) => !published) : Promise.resolve(false),
        getOwnConsentPrompt(context),
        context.link ? listMyAssignments(context, query) : Promise.resolve(null),
    ]);
    const pendingCount = upcoming?.pendingCount ?? 0;
    const totalPages = upcoming ? Math.max(1, Math.ceil(upcoming.pagination.total / upcoming.pagination.pageSize)) : 1;

    return (
        <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-1">
                <h1 className="type-title">{church.name}</h1>
                <p className="text-muted-foreground">{t("greeting", { name: user.name })}</p>
            </div>
            {upcoming && (
                <section aria-labelledby="upcoming-assignments" className="space-y-4 rounded-xl border bg-card p-6 text-card-foreground">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                            <h2 id="upcoming-assignments" className="type-heading">
                                {t("upcomingAssignmentsTitle")}
                            </h2>
                            {pendingCount > 0 && <Badge>{t("needsResponseCount", { count: pendingCount })}</Badge>}
                        </div>
                        <Link
                            href={`/${church.slug}/schedules`}
                            prefetch={false}
                            className={buttonVariants({ variant: "outline", size: "sm" })}>
                            {t("viewAllSchedules")}
                        </Link>
                    </div>
                    {upcoming.data.length === 0 ? (
                        <p className="text-sm text-muted-foreground">{t("noUpcomingAssignments")}</p>
                    ) : (
                        <>
                            <ul className="divide-y">
                                {upcoming.data.map((assignment) => (
                                    <li key={assignment.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                                        <div className="min-w-0 space-y-1 break-words">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Link
                                                    href={`/${church.slug}/schedules/${assignment.service.id}/${assignment.ministry.ministryId}`}
                                                    prefetch={false}
                                                    className="font-semibold underline-offset-4 hover:underline">
                                                    {assignment.service.name}
                                                </Link>
                                                {assignment.needsResponse && <Badge>{schedules("needsResponse")}</Badge>}
                                                {assignment.status === "pending" && !assignment.needsResponse && (
                                                    <Badge variant="outline">{schedules("assignmentPending")}</Badge>
                                                )}
                                                {assignment.status === "confirmed" && (
                                                    <Badge variant="secondary">{schedules("assignmentConfirmed")}</Badge>
                                                )}
                                                {assignment.status === "declined" && (
                                                    <Badge variant="destructive">{schedules("assignmentDeclined")}</Badge>
                                                )}
                                                {assignment.service.status === "cancelled" && (
                                                    <Badge variant="outline">{services("cancelled")}</Badge>
                                                )}
                                                {assignment.service.timeStatus === "pending" && (
                                                    <Badge variant="outline">{services("timePending")}</Badge>
                                                )}
                                            </div>
                                            <p className="text-sm text-muted-foreground">
                                                {format.dateTime(new Date(`${assignment.service.localDate}T00:00:00Z`), {
                                                    dateStyle: "long",
                                                    timeZone: "UTC",
                                                })}
                                                {" · "}
                                                {formatServiceHours(format, services, assignment.service)}
                                            </p>
                                            <p className="text-sm text-muted-foreground">
                                                {assignment.ministry.name}
                                                {" · "}
                                                {assignment.positionName ?? schedules("implicitPosition")}
                                            </p>
                                            <MyConflictList conflicts={assignment.conflicts} />
                                            {assignment.confirmationDeadline && (
                                                <p className="text-sm text-muted-foreground">
                                                    {schedules("confirmBy", {
                                                        date: format.dateTime(new Date(`${assignment.confirmationDeadline}T00:00:00Z`), {
                                                            dateStyle: "long",
                                                            timeZone: "UTC",
                                                        }),
                                                    })}
                                                </p>
                                            )}
                                        </div>
                                        <AssignmentResponseActions
                                            churchId={church.id}
                                            schedule={{ serviceId: assignment.service.id, ministryId: assignment.ministry.ministryId }}
                                            assignmentId={assignment.id}
                                            publishedAt={assignment.publishedAt.toISOString()}
                                            canConfirm={assignment.canConfirm}
                                            canDecline={assignment.canDecline}
                                        />
                                    </li>
                                ))}
                            </ul>
                            {totalPages > 1 && (
                                <nav aria-label={schedules("pagination")} className="flex items-center justify-between pt-2">
                                    {upcoming.pagination.page > 1 ? (
                                        <Link
                                            href={`/${church.slug}?page=${upcoming.pagination.page - 1}`}
                                            prefetch={false}
                                            className={buttonVariants({ variant: "outline", size: "sm" })}>
                                            {schedules("previousPage")}
                                        </Link>
                                    ) : (
                                        <span />
                                    )}
                                    {upcoming.pagination.page < totalPages && (
                                        <Link
                                            href={`/${church.slug}?page=${upcoming.pagination.page + 1}`}
                                            prefetch={false}
                                            className={buttonVariants({ variant: "outline", size: "sm" })}>
                                            {schedules("nextPage")}
                                        </Link>
                                    )}
                                </nav>
                            )}
                        </>
                    )}
                </section>
            )}
            {consentPrompt && (
                <section className="space-y-4 rounded-xl border bg-card p-6 text-card-foreground">
                    <h2 className="type-heading">{consent("title")}</h2>
                    <PrivacyNoticeView notice={consentPrompt.notice} />
                    <OwnConsentActions
                        churchId={church.id}
                        answer={{ language: consentPrompt.notice.language, version: consentPrompt.notice.version }}
                    />
                </section>
            )}
            {showPrivacySetup && (
                <PrivacySetupCard
                    church={{ id: church.id, name: church.name, country: church.country, version: church.updatedAt.toISOString() }}
                    noticeHref={`/${church.slug}/privacy-notice`}
                    contact={church.dataProtectionContact}
                    administrator={{ name: user.name, email: user.email }}
                />
            )}
        </div>
    );
}
