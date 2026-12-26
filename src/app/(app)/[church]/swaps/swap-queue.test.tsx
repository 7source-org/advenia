import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { SwapRequestDetail } from "@/features/swaps/schemas";
import { renderWithIntl } from "@test/helpers/render";
import { acceptSwapAction } from "./actions";
import type { SwapQueueData } from "./queue-data";
import { SwapQueue } from "./swap-queue";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
    ...(await original<typeof import("next/navigation")>()),
    useRouter: () => router,
    usePathname: () => window.location.pathname,
    useSearchParams: () => new URLSearchParams(window.location.search),
}));
// Outside the build `next/link` is the Pages Router's, which does not call `onNavigate`
vi.mock("next/link", () => ({
    default: ({
        onNavigate,
        prefetch: _prefetch,
        replace: _replace,
        scroll: _scroll,
        ...props
    }: React.ComponentProps<"a"> & {
        prefetch?: boolean;
        replace?: boolean;
        scroll?: boolean;
        onNavigate?: (event: { preventDefault: () => void }) => void;
    }) => (
        <a
            {...props}
            onClick={(event) => {
                event.preventDefault();
                onNavigate?.({ preventDefault: () => undefined });
            }}
        />
    ),
}));
vi.mock("./actions", () => ({ acceptSwapAction: vi.fn(), refuseSwapAction: vi.fn(), withdrawSwapAction: vi.fn() }));

const request = (id: string, requester: string): SwapRequestDetail => ({
    id,
    kind: "handover",
    status: "pending",
    voidReason: null,
    ministry: { ministryId: "m1", name: "Sound" },
    requester: { personId: `${id}-requester`, name: requester, photo: null },
    recipient: { personId: "carol", name: "Carol", photo: null },
    requesterAwaitingConsent: false,
    recipientAwaitingConsent: false,
    requesterAssignment: {
        id: `${id}-assignment`,
        scheduleId: "s1",
        positionId: "p1",
        positionName: "Operator",
        status: "confirmed",
        service: {
            id: "v1",
            name: "Sabbath morning",
            localDate: "2029-06-02",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            timeZone: "UTC",
            status: "scheduled",
            timeStatus: "resolved",
            hasStarted: false,
        },
    },
    targetAssignment: null,
    resultRequesterAssignmentId: null,
    resultRecipientAssignmentId: null,
    reason: null,
    role: "recipient",
    canAccept: true,
    canRefuse: true,
    canWithdraw: false,
    acceptBlocker: null,
    createdAt: new Date("2029-05-01T00:00:00Z"),
    resolvedAt: null,
    updatedAt: new Date("2029-05-01T00:00:00Z"),
});
const fromAlice = request("r1", "Alice");
const fromBob = request("r2", "Bob");

type Shown = Partial<Omit<SwapQueueData, "list" | "filters">> & {
    filters?: Partial<SwapQueueData["filters"]>;
    requests?: SwapRequestDetail[];
    total?: number;
};
function queue({ filters, requests = [fromAlice, fromBob], total = requests.length, ...data }: Shown = {}) {
    const shown = { scope: "mine" as const, ministryId: undefined, status: "all" as const, page: 1, ...filters };
    return (
        <SwapQueue
            church={{ id: "c1", slug: "central" }}
            hasLink
            canSeeChurchScope={false}
            data={{
                filters: shown,
                list: {
                    data: requests,
                    pendingReceivedCount: 0,
                    oversightMinistries: [],
                    pagination: { page: shown.page, pageSize: 20, total },
                },
                selected: requests[0] ?? null,
                requested: false,
                canPropose: false,
                ...data,
            }}
        />
    );
}

const link = (name: string | RegExp) => screen.getByRole("link", { name });

function stubViewport(wide: boolean) {
    vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query.includes("64rem") ? wide : false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
    }));
}

beforeEach(() => {
    vi.clearAllMocks();
    stubViewport(true);
    delete document.documentElement.dataset.move;
    window.history.replaceState(null, "", "/central/swaps");
});

it("marks the request of the address, and only says that the first one is shown when none was asked for", () => {
    const { rerender } = renderWithIntl(queue({ selected: fromBob, requested: true }));
    expect(link(/Bob → Carol/)).toHaveAttribute("aria-current", "true");
    expect(link(/Alice → Carol/)).not.toHaveAttribute("aria-current");

    rerender(queue());
    expect(link(/Alice → Carol/)).not.toHaveAttribute("aria-current");
    expect(link(/Alice → Carol/)).toHaveAccessibleName(/Selected/);
    expect(link(/Bob → Carol/)).not.toHaveAccessibleName(/Selected/);
});

it("leads from an open request back to the list it is in", () => {
    const filters = { status: "pending", page: 2 } as const;
    const { rerender } = renderWithIntl(queue({ requested: true, filters, total: 30 }));
    expect(link("Back to requests")).toHaveAttribute("href", "/central/swaps?status=pending&page=2");
    // A request that may not be read has the same way out
    rerender(queue({ requested: true, selected: null }));
    expect(screen.getByText("This request is not available to you.")).toBeInTheDocument();
    expect(link("Back to requests")).toHaveAttribute("href", "/central/swaps");

    rerender(queue());
    expect(screen.queryByRole("link", { name: "Back to requests" })).not.toBeInTheDocument();
});

it("marks the filter in use, also one that has no button of its own", () => {
    const current = () =>
        within(screen.getByRole("group", { name: "Filter by status" }))
            .getAllByRole("link")
            .filter((filter) => filter.hasAttribute("aria-current"))
            .map((filter) => filter.textContent);
    const { rerender } = renderWithIntl(queue());
    expect(current()).toEqual(["All"]);
    rerender(queue({ filters: { status: "pending" } }));
    expect(current()).toEqual(["Pending"]);
    rerender(queue({ filters: { status: "accepted" } }));
    expect(current()).toEqual(["Accepted"]);
});

it("names the queue and says which page of it is open", () => {
    window.history.replaceState(null, "", "/central/swaps?status=history&page=2");
    renderWithIntl(queue({ filters: { status: "history", page: 2 }, total: 90 }));
    const requests = within(screen.getByRole("region", { name: "Requests" }));
    expect(requests.getByText("Page 2 of 5")).toBeInTheDocument();
    expect(requests.getByRole("link", { name: "Previous" })).toHaveAttribute("href", "/central/swaps?status=history");
    expect(requests.getByRole("link", { name: "Next" })).toHaveAttribute("href", "/central/swaps?status=history&page=3");
});

it("shows free buttons on another request while one is being accepted", async () => {
    let answered!: (result: { ok: true; data: undefined }) => void;
    vi.mocked(acceptSwapAction).mockReturnValueOnce(new Promise((resolve) => (answered = resolve)));
    const { rerender } = renderWithIntl(queue({ requested: true }));
    await userEvent.click(screen.getByRole("button", { name: "Accept handover" }));
    expect(screen.getByRole("button", { name: "Accepting…" })).toBeInTheDocument();

    rerender(queue({ requested: true, selected: fromBob }));
    expect(screen.getByRole("button", { name: "Accept handover" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Refuse" })).toBeEnabled();
    await act(async () => answered({ ok: true, data: undefined }));
});

it("puts the request being answered in the address, so that the next one does not take its place", async () => {
    vi.mocked(acceptSwapAction).mockImplementation(async () => {
        // Before the action: the page it brings back is already the one of this request
        expect(window.location.search).toBe("?status=pending&request=r1");
        return { ok: true, data: undefined };
    });
    window.history.replaceState(null, "", "/central/swaps?status=pending");
    renderWithIntl(queue({ filters: { status: "pending" } }));
    await userEvent.click(screen.getByRole("button", { name: "Accept handover" }));
    expect(acceptSwapAction).toHaveBeenCalledWith("c1", "r1");
    expect(window.location.search).toBe("?status=pending&request=r1");
});

it("moves the focus to the title of the queue as the filters are cleared", async () => {
    renderWithIntl(queue({ requests: [], filters: { status: "pending" } }));
    await userEvent.click(link("Clear filters"));
    expect(screen.getByRole("heading", { name: "Requests" })).toHaveFocus();
});

it("does not ask to select a request where there is none", () => {
    renderWithIntl(queue({ requests: [] }));
    expect(screen.getByText("No Swap or Handover requests here yet.")).toBeInTheDocument();
    expect(screen.queryByText("Select a request to see its details.")).not.toBeInTheDocument();
});

it("on a phone, opening slides from the right and focuses the title, and Back slides from the left restoring scroll and item focus", async () => {
    stubViewport(false);
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    Object.defineProperty(window, "scrollY", { value: 360, configurable: true });

    const { rerender } = renderWithIntl(queue());
    await userEvent.click(link(/Bob → Carol/));

    // Detail opens: slides from the right ("later") and focuses the request title
    rerender(queue({ selected: fromBob, requested: true }));
    expect(document.documentElement.dataset.move).toBe("later");
    expect(screen.getByRole("heading", { level: 2, name: "Bob → Carol" })).toHaveFocus();

    // Back to requests: slides from the left ("earlier"), restores scroll, and focuses the request's item
    await userEvent.click(link("Back to requests"));
    rerender(queue());
    expect(document.documentElement.dataset.move).toBe("earlier");
    expect(scrollTo).toHaveBeenCalledWith(0, 360);
    expect(link(/Bob → Carol/)).toHaveFocus();

    scrollTo.mockRestore();
});

it("does not slide on a wide screen, on browser Back, on direct opening, or after answering", async () => {
    // 1. Wide screen: opening a request is instant
    stubViewport(true);
    const { rerender, unmount } = renderWithIntl(queue());
    await userEvent.click(link(/Bob → Carol/));
    rerender(queue({ selected: fromBob, requested: true }));
    expect(document.documentElement.dataset.move).toBeUndefined();
    unmount();

    // 2. Phone: direct opening (from e-mail or bell) is instant
    stubViewport(false);
    const phone = renderWithIntl(queue({ selected: fromBob, requested: true }));
    expect(document.documentElement.dataset.move).toBeUndefined();

    // 3. Phone: answering keeps the open request without sliding
    phone.rerender(queue({ selected: { ...fromBob, status: "accepted", resolvedAt: new Date("2029-05-02T00:00:00Z") }, requested: true }));
    expect(document.documentElement.dataset.move).toBeUndefined();

    // 4. Phone: browser Back is instant even after clicking Back to requests was cancelled by popstate
    window.dispatchEvent(new PopStateEvent("popstate"));
    phone.rerender(queue());
    expect(document.documentElement.dataset.move).toBeUndefined();
});
