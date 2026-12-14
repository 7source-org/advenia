import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { OwnConsentActions } from "@/components/privacy/own-consent-actions";
import { WelcomePhrase } from "@/components/welcome-phrase";
import type { HomeSwapRequest } from "@/features/home/schemas";
import { getChurchHome } from "@/features/home/service";
import type { MyAssignment } from "@/features/schedules/schemas";
import { opensUnifiedSchedule } from "@/features/schedules/unified-access";
import { requireSession } from "@/lib/auth";
import { currentChurch } from "./current-church";
import { type HomeAssignmentCardItem, HomeAssignmentsList } from "./home-assignments-list";
import { HomeChurchAttention } from "./home-church-attention";
import { HomeMinistryAttentionSection } from "./home-ministry-attention";
import { HomeNextServiceCard } from "./home-next-service-card";
import { HomeReceivedSwaps, HomeSentSwaps, type HomeSwapCardItem } from "./home-swap-cards";

type ChurchPageProps = {
    params: Promise<{ church: string }>;
};

export async function generateMetadata({ params }: ChurchPageProps): Promise<Metadata> {
    const { church } = await currentChurch((await params).church);
    return { title: church.name };
}

function toSwapCardItem(swap: HomeSwapRequest): HomeSwapCardItem {
    return {
        id: swap.id,
        kind: swap.kind,
        ministry: swap.ministry,
        requesterName: swap.requester?.name ?? null,
        recipientName: swap.recipient?.name ?? null,
        requesterAssignment: swap.requesterAssignment,
        targetAssignment: swap.targetAssignment,
        reason: swap.reason ?? null,
        canAccept: swap.canAccept,
        canRefuse: swap.canRefuse,
        canWithdraw: swap.canWithdraw,
        acceptBlocker: swap.acceptBlocker,
        conflicts: swap.conflicts ?? [],
    };
}

function toAssignmentCardItem(assignment: MyAssignment): HomeAssignmentCardItem {
    return {
        id: assignment.id,
        scheduleId: assignment.scheduleId,
        publishedAt: assignment.publishedAt.toISOString(),
        positionId: assignment.positionId,
        positionName: assignment.positionName,
        status: assignment.status,
        confirmationDeadline: assignment.confirmationDeadline,
        urgencyBadge: assignment.urgencyBadge,
        needsResponse: assignment.needsResponse,
        canConfirm: assignment.canConfirm,
        canDecline: assignment.canDecline,
        canInitiateSwap: assignment.canInitiateSwap,
        swapBlocker: assignment.swapBlocker,
        service: {
            id: assignment.service.id,
            name: assignment.service.name,
            localDate: assignment.service.localDate,
            startTime: assignment.service.startTime,
            endTime: assignment.service.endTime,
            endsNextDay: assignment.service.endsNextDay,
            timeZone: assignment.service.timeZone,
            status: assignment.service.status,
            timeStatus: assignment.service.timeStatus,
        },
        ministry: assignment.ministry,
        conflicts: assignment.conflicts,
        pendingSwap: assignment.pendingSwap ? { id: assignment.pendingSwap.id, kind: assignment.pendingSwap.kind } : null,
    };
}

/** Unified Church Home: Variant C ("Foco e Ritmo") single-column surface layout backed by `getChurchHome`. */
export default async function ChurchHomePage({ params }: ChurchPageProps) {
    const context = await currentChurch((await params).church);
    const { church } = context;
    const { user } = await requireSession();
    const [t, consent, home] = await Promise.all([getTranslations("ChurchHome"), getTranslations("Consent"), getChurchHome(context)]);

    const personal = home.personal;
    const pendingAssignments = personal?.assignments.pendingCount ?? 0;
    const pendingReceivedSwaps = personal?.receivedSwaps.total ?? 0;
    const showSummaryPill = personal !== null && (pendingAssignments > 0 || pendingReceivedSwaps > 0);

    return (
        <>
            <div className="mx-auto flex w-full max-w-5xl flex-col gap-8">
                <header className="flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-0.5">
                        <h1 className="text-xs font-semibold tracking-wider text-primary uppercase">{church.name}</h1>
                        <p className="type-title">{t("greeting", { name: user.name })}</p>
                    </div>
                    {showSummaryPill && (
                        <div
                            role="status"
                            className="flex flex-wrap items-center gap-2 rounded-full border bg-card px-4 py-2 text-xs font-medium shadow-xs">
                            {pendingAssignments > 0 && (
                                <span className="flex items-center gap-1.5 text-primary">
                                    <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
                                    {t("summaryPendingAssignments", { count: pendingAssignments })}
                                </span>
                            )}
                            {pendingAssignments > 0 && pendingReceivedSwaps > 0 && (
                                <span className="text-muted-foreground" aria-hidden="true">
                                    {"·"}
                                </span>
                            )}
                            {pendingReceivedSwaps > 0 && <span>{t("summaryReceivedSwaps", { count: pendingReceivedSwaps })}</span>}
                        </div>
                    )}
                </header>

                {personal && (
                    <div className="flex flex-col gap-6">
                        {personal.consentPrompt && (
                            <section
                                aria-labelledby="home-own-consent"
                                className="space-y-4 rounded-2xl bg-card p-6 text-card-foreground shadow-xs ring-2 ring-primary/25">
                                <h2 id="home-own-consent" className="type-heading">
                                    {consent("title")}
                                </h2>
                                <PrivacyNoticeView notice={personal.consentPrompt.notice} />
                                <OwnConsentActions
                                    churchId={church.id}
                                    answer={{
                                        language: personal.consentPrompt.notice.language,
                                        version: personal.consentPrompt.notice.version,
                                    }}
                                />
                            </section>
                        )}

                        <HomeReceivedSwaps
                            churchId={church.id}
                            churchSlug={church.slug}
                            items={personal.receivedSwaps.items.map(toSwapCardItem)}
                            hasMore={personal.receivedSwaps.hasMore}
                        />

                        <HomeAssignmentsList
                            churchId={church.id}
                            churchSlug={church.slug}
                            initialItems={personal.assignments.items.map(toAssignmentCardItem)}
                            initialTotal={personal.assignments.total}
                            pendingCount={personal.assignments.pendingCount}
                            initialHasMore={personal.assignments.hasMore}
                        />

                        <HomeSentSwaps
                            churchId={church.id}
                            churchSlug={church.slug}
                            items={personal.sentSwaps.items.map(toSwapCardItem)}
                            hasMore={personal.sentSwaps.hasMore}
                        />
                    </div>
                )}

                <HomeNextServiceCard
                    churchSlug={church.slug}
                    nextService={home.nextService}
                    opensService={opensUnifiedSchedule(context, (home.nextService?.ministries.length ?? 0) > 0)}
                />

                {home.churchAttention && (
                    <HomeChurchAttention
                        church={{
                            id: church.id,
                            slug: church.slug,
                            name: church.name,
                            country: church.country,
                            version: church.updatedAt.toISOString(),
                        }}
                        contact={church.dataProtectionContact}
                        administrator={{ name: user.name, email: user.email }}
                        attention={home.churchAttention}
                    />
                )}
                {home.ministryAttention && <HomeMinistryAttentionSection churchSlug={church.slug} attention={home.ministryAttention} />}
            </div>
            {/* Nothing of ours or of Scripture beside the Consent question: the choice is free */}
            {!personal?.consentPrompt && <WelcomePhrase subject="home" />}
        </>
    );
}
