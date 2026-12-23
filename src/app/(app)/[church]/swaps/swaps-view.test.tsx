import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SwapList, SwapOptions, SwapRequestDetail } from "@/features/swaps/schemas";
import { Toaster } from "@/components/ui/sonner";
import { renderWithIntl } from "@test/helpers/render";
import { createSwapAction, loadSwapOptionsAction, refuseSwapAction } from "./actions";
import { type InitiableAssignment, type InitialSwapComposer, SwapsView } from "./swaps-view";

vi.mock("next/navigation", async (original) => ({
    ...(await original<typeof import("next/navigation")>()),
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("./actions", () => ({
    acceptSwapAction: vi.fn(),
    createSwapAction: vi.fn(),
    loadSwapOptionsAction: vi.fn(),
    refuseSwapAction: vi.fn(),
    withdrawSwapAction: vi.fn(),
}));

const mine = (id: string, serviceName: string) =>
    ({
        id,
        positionName: "Operator",
        publishedAt: new Date("2029-05-01T00:00:00Z"),
        ministry: { ministryId: "sound", name: "Sound" },
        service: {
            name: serviceName,
            localDate: "2029-06-02",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            timeZone: "UTC",
            timeStatus: "ok",
        },
    }) as unknown as InitiableAssignment;

const week1 = mine("a1", "Week 1");
const week3 = mine("a3", "Week 3");

const SOURCE_GONE = "The Assignment you chose can no longer be swapped or handed over.";
const TARGET_GONE = "The colleague's Assignment you chose is not available for a Swap with yours.";
const NOTHING_TO_OFFER = "You have no Assignment that can be swapped or handed over now.";

function openComposer(
    initialComposer: InitialSwapComposer | null,
    assignments: readonly InitiableAssignment[],
    selected: SwapRequestDetail | null = null,
) {
    renderWithIntl(
        <SwapsView
            churchId="c1"
            churchSlug="central"
            statusFilter="all"
            scope="mine"
            ministryId={null}
            hasLink
            canSeeChurchScope={false}
            oversightMinistries={[]}
            page={1}
            list={{ data: [], pagination: { page: 1, pageSize: 20, total: 0 } } as unknown as SwapList}
            selected={selected}
            initiableAssignments={assignments}
            initialComposer={initialComposer}
        />,
    );
    renderWithIntl(<Toaster theme="light" />);
}

// Sonner keeps its toasts outside React: one left open would show in the next test
afterEach(() => void toast.dismiss());

describe("the Swap composer opened from a link", () => {
    beforeEach(() => {
        vi.mocked(loadSwapOptionsAction).mockReset();
        vi.mocked(loadSwapOptionsAction).mockImplementation(async (_church, assignmentId) => ({
            ok: true,
            data: {
                assignment: [week1, week3].find(({ id }) => id === assignmentId),
                blocker: null,
                pendingSwapId: null,
                swapTargets: [{ ...mine("b2", "Week 2"), assignmentId: "b2", person: { personId: "p2", name: "Bob" }, conflicts: [] }],
                handoverRecipients: [],
            } as unknown as SwapOptions,
        }));
    });

    it("says that the chosen Assignment can no longer be swapped and selects no other in its place", async () => {
        const user = userEvent.setup();
        openComposer({ kind: "swap", assignmentId: "a1" }, [week3]);

        expect(screen.getByText(SOURCE_GONE)).toBeInTheDocument();
        expect(screen.getByLabelText("1. Your Assignment")).toHaveValue("");
        expect(loadSwapOptionsAction).not.toHaveBeenCalled();

        await user.selectOptions(screen.getByLabelText("1. Your Assignment"), "a3");
        expect(await screen.findByRole("button", { name: /Bob/ })).toBeInTheDocument();
        expect(screen.queryByText(SOURCE_GONE)).not.toBeInTheDocument();
    });

    it("says so when there is nothing at all to offer", () => {
        openComposer({ kind: "handover", assignmentId: "a1" }, []);

        expect(screen.getByText(SOURCE_GONE)).toBeInTheDocument();
        expect(screen.getByText(NOTHING_TO_OFFER)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Send request" })).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Back to requests" })).toBeInTheDocument();
    });

    it("reports a colleague's Assignment that stopped being eligible, until another is chosen", async () => {
        const user = userEvent.setup();
        openComposer({ kind: "swap", assignmentId: "a1", targetAssignmentId: "gone", targetMinistryId: "sound" }, [week1, week3]);

        expect(await screen.findByText(TARGET_GONE)).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: /Bob/ }));
        expect(screen.queryByText(TARGET_GONE)).not.toBeInTheDocument();
    });

    it("reports a colleague's Assignment when none of the person's own can be swapped for it", () => {
        openComposer({ kind: "swap", assignmentId: null, targetAssignmentId: "gone" }, [week1]);

        expect(screen.getByText(TARGET_GONE)).toBeInTheDocument();
        expect(screen.getByLabelText("1. Your Assignment")).toHaveValue("");
    });

    it("selects both Assignments of a link that is still valid", async () => {
        openComposer({ kind: "swap", assignmentId: "a3", targetAssignmentId: "b2", targetMinistryId: "sound" }, [week1, week3]);

        expect(screen.getByLabelText("1. Your Assignment")).toHaveValue("a3");
        await waitFor(() => expect(screen.getByRole("button", { name: /Bob/ })).toHaveAttribute("aria-pressed", "true"));
        expect(screen.queryByText(SOURCE_GONE)).not.toBeInTheDocument();
        expect(screen.queryByText(TARGET_GONE)).not.toBeInTheDocument();
    });

    it("keeps the request being written when there is no connection", async () => {
        const user = userEvent.setup();
        vi.mocked(createSwapAction).mockRejectedValueOnce(new TypeError("Failed to fetch"));
        openComposer({ kind: "swap", assignmentId: "a1", targetAssignmentId: "b2" }, [week1]);
        await waitFor(() => expect(screen.getByRole("button", { name: /Bob/ })).toHaveAttribute("aria-pressed", "true"));
        await user.type(screen.getByLabelText("Reason (optional)"), "Out of town");
        await user.click(screen.getByRole("button", { name: "Send request" }));

        expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
        expect(screen.getByLabelText("Reason (optional)")).toHaveValue("Out of town");
        expect(createSwapAction).toHaveBeenCalledOnce();
    });

    it("stops loading the options when there is no connection", async () => {
        vi.mocked(loadSwapOptionsAction).mockRejectedValueOnce(new TypeError("Failed to fetch"));
        openComposer({ kind: "swap", assignmentId: "a1" }, [week1]);

        expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
        expect(screen.queryByText("Loading eligible options...")).not.toBeInTheDocument();
    });
});

it("says that an answer was not sent when there is no connection", async () => {
    vi.mocked(refuseSwapAction).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const request = {
        id: "r1",
        kind: "swap",
        status: "pending",
        role: "recipient",
        canAccept: true,
        canRefuse: true,
        reason: "Can we switch?",
        createdAt: new Date("2029-05-02T00:00:00Z"),
        ministry: { ministryId: "sound", name: "Sound" },
        requester: { personId: "p2", name: "Bob" },
        recipient: { personId: "p1", name: "Alice" },
        requesterAssignment: week1,
        targetAssignment: week3,
    } as unknown as SwapRequestDetail;
    openComposer(null, [], request);
    await userEvent.click(screen.getByRole("button", { name: "Refuse" }));

    expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Refuse" })).toBeEnabled();
});
