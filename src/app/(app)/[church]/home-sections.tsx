import { getTranslations } from "next-intl/server";
import { cache } from "react";
import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { OwnConsentActions } from "@/components/privacy/own-consent-actions";
import { Skeleton } from "@/components/ui/skeleton";
import type { ChurchContext } from "@/features/churches/service";
import {
    homeSectionsOf,
    prepareChurchHome,
    readChurchAttention,
    readMinistryAttention,
    readNextService,
    readPersonalSection,
} from "@/features/home/service";
import { opensUnifiedSchedule } from "@/features/schedules/unified-access";
import { HomeAssignmentsList } from "./home-assignments-list";
import { HomeChurchAttention } from "./home-church-attention";
import { toAssignmentCardItem, toReceivedSwapItem, toSentSwapItem } from "./home-items";
import { HomeMinistryAttentionSection } from "./home-ministry-attention";
import { HomeNextServiceCard } from "./home-next-service-card";
import { HomeReceivedSwaps, HomeSentSwaps } from "./home-swap-cards";

// The parts of Church Home that the page sends one by one. Each reads its own section, all after the one preparation of the
// request, whose writes come before every read.

type SectionProps = { context: ChurchContext };

const prepared = cache(prepareChurchHome);
const personalOf = cache(async (context: ChurchContext) => readPersonalSection(await prepared(context)));

/** Whether Home shows the reader the question of their own Consent; also when that could not be read, so nobody is influenced. */
export async function asksForConsent(context: ChurchContext) {
    if (!homeSectionsOf(context).personal) return false;
    return personalOf(context).then(
        (personal) => !!personal?.consentPrompt,
        () => true,
    );
}

/** What waits for the reader's answer, counted in the header. Nothing when it could not be read: the section below says so. */
export async function PendingSummary({ context }: SectionProps) {
    const [t, personal] = await Promise.all([getTranslations("ChurchHome"), personalOf(context).catch(() => null)]);
    const assignments = personal?.assignments.pendingCount ?? 0;
    const swaps = personal?.receivedSwaps.total ?? 0;
    if (assignments === 0 && swaps === 0) return null;

    return (
        <div className="flex flex-wrap items-center gap-2 rounded-full border bg-card px-4 py-2 text-xs font-medium shadow-xs">
            {assignments > 0 && (
                <span className="flex items-center gap-1.5 text-primary">
                    <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
                    {t("summaryPendingAssignments", { count: assignments })}
                </span>
            )}
            {assignments > 0 && swaps > 0 && (
                <span className="text-muted-foreground" aria-hidden="true">
                    {"·"}
                </span>
            )}
            {swaps > 0 && <span>{t("summaryReceivedSwaps", { count: swaps })}</span>}
        </div>
    );
}

export async function PersonalSection({ context }: SectionProps) {
    const { church } = context;
    const [consent, personal] = await Promise.all([getTranslations("Consent"), personalOf(context)]);
    if (!personal) return null;

    return (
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
                items={personal.receivedSwaps.items.map(toReceivedSwapItem)}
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
                items={personal.sentSwaps.items.map(toSentSwapItem)}
                hasMore={personal.sentSwaps.hasMore}
            />
        </div>
    );
}

export async function NextServiceSection({ context }: SectionProps) {
    const nextService = await readNextService(await prepared(context));
    return (
        <HomeNextServiceCard
            churchSlug={context.church.slug}
            nextService={nextService}
            opensService={opensUnifiedSchedule(context, (nextService?.ministries.length ?? 0) > 0)}
        />
    );
}

export async function ChurchAttentionSection({
    context,
    administrator,
}: SectionProps & { administrator: { name: string; email: string } }) {
    const { church } = context;
    const attention = await readChurchAttention(await prepared(context));
    if (!attention) return null;
    return (
        <HomeChurchAttention
            church={{
                id: church.id,
                slug: church.slug,
                name: church.name,
                country: church.country,
                version: church.updatedAt.toISOString(),
            }}
            contact={church.dataProtectionContact}
            administrator={administrator}
            attention={attention}
        />
    );
}

export async function MinistryAttentionSection({ context }: SectionProps) {
    const attention = await readMinistryAttention(await prepared(context));
    return attention && <HomeMinistryAttentionSection churchSlug={context.church.slug} attention={attention} />;
}

/** The place of a part still being read: the height of one card, so little moves when it arrives. */
export async function HomeSectionSkeleton() {
    const t = await getTranslations("Common");
    return (
        <div aria-busy="true" className="space-y-3">
            <p className="sr-only">{t("loading")}</p>
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-32 rounded-2xl" />
        </div>
    );
}
