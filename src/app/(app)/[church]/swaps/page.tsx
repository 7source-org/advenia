import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { listSwapsQuery, type SwapRequestDetail } from "@/features/swaps/schemas";
import { getSwap, listMyInitiableAssignments, listSwaps } from "@/features/swaps/service";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { SwapsView } from "./swaps-view";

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
    const requestedId = typeof search.request === "string" ? search.request : undefined;
    const query = listSwapsQuery.catch(listSwapsQuery.parse({})).parse({ status: rawStatus, page: rawPage });

    const [list, initiableAssignments] = await Promise.all([listSwaps(context, query), listMyInitiableAssignments(context)]);

    const initialSelectedId = requestedId ?? list.data[0]?.id ?? null;
    let selectedDetail: SwapRequestDetail | null = null;
    if (initialSelectedId) {
        selectedDetail = await getSwap(context, initialSelectedId).catch((error: unknown) => {
            if (error instanceof ApiError && [400, 403, 404].includes(error.status)) return null;
            throw error;
        });
    }
    if (!selectedDetail && list.data[0]) {
        selectedDetail = await getSwap(context, list.data[0].id).catch((error: unknown) => {
            if (error instanceof ApiError && [400, 403, 404].includes(error.status)) return null;
            throw error;
        });
    }

    return (
        <SwapsView
            churchId={context.church.id}
            churchSlug={context.church.slug}
            statusFilter={query.status}
            page={query.page}
            list={list}
            selected={selectedDetail}
            initiableAssignments={initiableAssignments}
        />
    );
}
