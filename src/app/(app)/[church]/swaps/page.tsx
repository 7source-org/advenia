import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listSwapsQuery, type SwapKind, type SwapRequestDetail, type SwapScope } from "@/features/swaps/schemas";
import {
    getSwap,
    listMyInitiableAssignments,
    listSwaps,
    listSwapsOversightMinistries,
    resolveTargetAssignmentMinistryId,
} from "@/features/swaps/service";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { type InitialSwapComposer, SwapsView } from "./swaps-view";

export async function generateMetadata() {
    const t = await getTranslations("Swaps");
    return { title: t("title") };
}

type Props = {
    params: Promise<{ church: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function SwapsPage({ params, searchParams }: Props) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:swaps")) notFound();

    const search = await searchParams;
    const rawStatus = typeof search.status === "string" ? search.status : undefined;
    const rawPage = typeof search.page === "string" ? search.page : undefined;
    const rawScope = typeof search.scope === "string" ? search.scope : undefined;
    const rawMinistryId = typeof search.ministryId === "string" ? search.ministryId : undefined;
    const requestedId = typeof search.request === "string" ? search.request : undefined;
    const rawNew = typeof search.new === "string" ? search.new : undefined;
    const rawAssignmentId = typeof search.assignmentId === "string" ? search.assignmentId : undefined;
    const rawKind = typeof search.kind === "string" ? search.kind : undefined;
    const rawTargetAssignmentId = typeof search.targetAssignmentId === "string" ? search.targetAssignmentId : undefined;

    const canSeeChurchScope = can(context, "church:swaps-all");
    const canSeeOversight = can(context, "church:swaps-oversight");
    const hasLink = context.link !== null;

    // The Instance administrator (unlinked) opens directly in Church scope; linked people default to My requests.
    const defaultScope: SwapScope = !hasLink && canSeeChurchScope ? "church" : "mine";

    const [oversightMinistries, initiableAssignments] = await Promise.all([
        listSwapsOversightMinistries(context),
        listMyInitiableAssignments(context),
    ]);

    let requestedDetail: SwapRequestDetail | null = null;
    if (requestedId) {
        requestedDetail = await getSwap(context, requestedId).catch((error: unknown) => {
            if (error instanceof ApiError && [400, 403, 404].includes(error.status)) return null;
            throw error;
        });
    }

    // If a leader/admin arrives via a direct link to a non-party request without an explicit scope, open the matching oversight scope.
    let initialScope: SwapScope = defaultScope;
    if (rawScope === "mine" || rawScope === "ministry" || rawScope === "church") {
        initialScope = rawScope;
    } else if (requestedDetail && requestedDetail.role === null && canSeeOversight) {
        initialScope = canSeeChurchScope ? "church" : "ministry";
    }

    // Clamp scope to what the viewer is allowed to open
    if (initialScope === "church" && !canSeeChurchScope) initialScope = canSeeOversight ? "ministry" : "mine";
    if (initialScope === "ministry" && !canSeeOversight) initialScope = "mine";
    if (initialScope === "mine" && !hasLink && canSeeChurchScope) initialScope = "church";

    const validMinistryId = rawMinistryId && oversightMinistries.some((m) => m.ministryId === rawMinistryId) ? rawMinistryId : undefined;

    const query = listSwapsQuery.catch(listSwapsQuery.parse({ scope: defaultScope })).parse({
        status: rawStatus,
        page: rawPage,
        scope: initialScope,
        ministryId: initialScope === "mine" ? undefined : validMinistryId,
    });

    const list = await listSwaps(context, query);

    // A request asked for by id and not readable is reported as such: opening another in its place would mislead.
    let selectedDetail: SwapRequestDetail | null = requestedDetail;
    if (!requestedId && list.data[0]) {
        selectedDetail = await getSwap(context, list.data[0].id).catch((error: unknown) => {
            if (error instanceof ApiError && [400, 403, 404].includes(error.status)) return null;
            throw error;
        });
    }

    const wantsCompose = !requestedId && (rawNew === "1" || Boolean(rawAssignmentId) || Boolean(rawTargetAssignmentId));
    let initialComposer: InitialSwapComposer | null = null;
    if (wantsCompose) {
        const targetMinistryId = rawTargetAssignmentId
            ? (rawMinistryId ?? (await resolveTargetAssignmentMinistryId(context, rawTargetAssignmentId)) ?? undefined)
            : undefined;
        const kind: SwapKind = rawTargetAssignmentId ? "swap" : rawKind === "handover" ? "handover" : "swap";
        const pool = targetMinistryId
            ? initiableAssignments.filter((a) => a.ministry.ministryId === targetMinistryId)
            : initiableAssignments;
        initialComposer = {
            kind,
            // The Assignment of the link even when it can no longer be swapped: the composer says so.
            assignmentId: rawAssignmentId ?? pool[0]?.id ?? null,
            ...(rawTargetAssignmentId && { targetAssignmentId: rawTargetAssignmentId }),
            ...(targetMinistryId && { targetMinistryId }),
        };
    }

    return (
        <>
            <SwapsView
                churchId={context.church.id}
                churchSlug={context.church.slug}
                statusFilter={query.status}
                scope={query.scope}
                ministryId={query.ministryId ?? null}
                hasLink={hasLink}
                canSeeChurchScope={canSeeChurchScope}
                oversightMinistries={list.oversightMinistries}
                page={query.page}
                list={list}
                selected={selectedDetail}
                requestUnavailable={Boolean(requestedId) && !requestedDetail}
                initiableAssignments={initiableAssignments}
                initialComposer={initialComposer}
            />
            <WelcomePhrase subject="swaps" />
        </>
    );
}
