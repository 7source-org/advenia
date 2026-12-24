import type { ChurchContext } from "@/features/churches/service";
import { listSwapsQuery, type SwapRequestDetail, type SwapScope } from "@/features/swaps/schemas";
import { getSwap, listMyInitiableAssignments, listSwaps, listSwapsOversightMinistries } from "@/features/swaps/service";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import type { QueueAddress } from "./swaps-address";

/** Null for a request that does not exist or may not be read: the page says the same for both. */
async function readableSwap(context: ChurchContext, id: string) {
    try {
        return await getSwap(context, id);
    } catch (error) {
        if (error instanceof ApiError && [400, 403, 404].includes(error.status)) return null;
        throw error;
    }
}

/** The scope of the address, within what the viewer may open. */
function scopeOf(context: ChurchContext, asked: string | undefined, requested: SwapRequestDetail | null): SwapScope {
    const all = can(context, "church:swaps-all");
    const oversight = can(context, "church:swaps-oversight");
    const widest: SwapScope = all ? "church" : oversight ? "ministry" : "mine";
    // Someone with no Link here has no requests of their own
    const own: SwapScope = !context.link && all ? "church" : "mine";
    if (asked === "church") return widest;
    if (asked === "ministry") return oversight ? "ministry" : own;
    if (asked === "mine") return own;
    // A leader who follows a link to a request between other people gets the list it is in
    return requested && requested.role === null && oversight ? widest : own;
}

/**
 * What the queue shows, with the reads that do not depend on each other running together. The caller has already checked
 * `church:swaps`; each read checks its own scope again.
 */
export async function readQueue(context: ChurchContext, address: QueueAddress) {
    const requested = address.request ? readableSwap(context, address.request) : null;
    // Read apart only to check the Ministry of the address: the list brings them too
    const oversight = address.ministryId ? listSwapsOversightMinistries(context) : null;

    const readList = async () => {
        const known = address.scope === "mine" || address.scope === "ministry" || address.scope === "church";
        const scope = scopeOf(context, address.scope, known ? null : await requested);
        const ministries = scope === "mine" ? null : await oversight;
        const ministryId = ministries?.find((ministry) => ministry.ministryId === address.ministryId)?.ministryId;
        const asked = listSwapsQuery
            .catch(listSwapsQuery.parse({ scope: scopeOf(context, undefined, null) }))
            .parse({ status: address.status, page: address.page, scope, ministryId });
        let query = asked;
        let list = await listSwaps(context, query);
        // Past the end, as after answering the last request of the last page: the last page there is
        const lastPage = Math.max(1, Math.ceil(list.pagination.total / list.pagination.pageSize));
        if (query.page > lastPage) {
            query = { ...asked, page: lastPage };
            list = await listSwaps(context, query);
        }
        // A request asked for and not readable is reported as such: opening another in its place would mislead
        const first = address.request ? undefined : list.data.at(0);
        return { query, list, first: first ? await readableSwap(context, first.id) : null };
    };

    const [{ query, list, first }, requestedDetail, initiable] = await Promise.all([
        readList(),
        requested,
        listMyInitiableAssignments(context),
        oversight,
    ]);
    return {
        filters: { scope: query.scope, ministryId: query.ministryId, status: query.status, page: query.page },
        list,
        selected: requestedDetail ?? first,
        /** The address names a request: without one, `selected` is the first of the list, which a phone does not open */
        requested: Boolean(address.request),
        canPropose: initiable.length > 0,
    };
}

export type SwapQueueData = Awaited<ReturnType<typeof readQueue>>;
