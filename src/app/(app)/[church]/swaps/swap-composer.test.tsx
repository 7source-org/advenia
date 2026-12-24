import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { renderWithIntl } from "@test/helpers/render";
import { createSwapAction, loadSwapOptionsAction } from "./actions";
import type { ComposerData, ComposerOptions, OwnAssignment } from "./composer-data";
import { SwapComposer } from "./swap-composer";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
    ...(await original<typeof import("next/navigation")>()),
    useRouter: () => router,
}));
vi.mock("./actions", () => ({ createSwapAction: vi.fn(), loadSwapOptionsAction: vi.fn() }));

const line = (serviceName: string) => ({
    positionName: "Operator",
    service: { name: serviceName, localDate: "2029-06-02", startTime: "09:00", endTime: "11:00", endsNextDay: false },
});
const mine = (id: string, serviceName: string): OwnAssignment => ({ id, ministryName: "Sound", ...line(serviceName) });
const week1 = mine("a1", "Week 1");
const week3 = mine("a3", "Week 3");
const PUBLISHED = "2029-05-01T00:00:00.000Z";

const optionsOf = (assignmentId: string): ComposerOptions => ({
    assignmentId,
    publishedAt: PUBLISHED,
    blocker: null,
    swapTargets: [{ assignmentId: "b2", publishedAt: PUBLISHED, personName: "Bob", conflicts: [], ...line("Week 2") }],
    handoverRecipients: [{ personId: "p3", name: "Carol" }],
});

const SOURCE_GONE = "The Assignment you chose can no longer be swapped or handed over.";
const TARGET_GONE = "The colleague's Assignment you chose is not available for a Swap with yours.";
const NOTHING_TO_OFFER = "You have no Assignment that can be swapped or handed over now.";

const composer = (initial: Partial<ComposerData>) => (
    <SwapComposer
        churchId="c1"
        churchSlug="central"
        initial={{ kind: "swap", assignmentId: null, targetAssignmentId: null, assignments: [], options: null, ...initial }}
    />
);

function openComposer(initial: Partial<ComposerData>) {
    const view = renderWithIntl(composer(initial));
    renderWithIntl(<Toaster theme="light" />);
    return view;
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadSwapOptionsAction).mockImplementation(async (_church, assignmentId) => ({ ok: true, data: optionsOf(assignmentId) }));
});
// Sonner keeps its toasts outside React: one left open would show in the next test
afterEach(() => void toast.dismiss());

it("opens with the options the server sent, and asks for them only when another Assignment is chosen", async () => {
    const user = userEvent.setup();
    openComposer({ assignmentId: "a1", assignments: [week1, week3], options: optionsOf("a1") });

    expect(screen.getByRole("button", { name: /Bob/ })).toBeInTheDocument();
    expect(loadSwapOptionsAction).not.toHaveBeenCalled();

    await user.selectOptions(screen.getByLabelText("1. Your Assignment"), "a3");
    expect(await screen.findByRole("button", { name: /Bob/ })).toBeInTheDocument();
    expect(loadSwapOptionsAction).toHaveBeenCalledExactlyOnceWith("c1", "a3");
});

it("says that the chosen Assignment can no longer be swapped and selects no other in its place", async () => {
    const user = userEvent.setup();
    openComposer({ assignmentId: "a1", assignments: [week3] });

    expect(screen.getByText(SOURCE_GONE)).toBeInTheDocument();
    expect(screen.getByLabelText("1. Your Assignment")).toHaveValue("");
    expect(loadSwapOptionsAction).not.toHaveBeenCalled();

    await user.selectOptions(screen.getByLabelText("1. Your Assignment"), "a3");
    expect(await screen.findByRole("button", { name: /Bob/ })).toBeInTheDocument();
    expect(screen.queryByText(SOURCE_GONE)).not.toBeInTheDocument();
});

it("says so when there is nothing at all to offer", () => {
    openComposer({ kind: "handover", assignmentId: "a1" });

    expect(screen.getByText(SOURCE_GONE)).toBeInTheDocument();
    expect(screen.getByText(NOTHING_TO_OFFER)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send request" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back to requests" })).toBeInTheDocument();
});

it("reports a colleague's Assignment that stopped being eligible, until another is chosen", async () => {
    const user = userEvent.setup();
    openComposer({ assignmentId: "a1", targetAssignmentId: "gone", assignments: [week1, week3], options: optionsOf("a1") });

    expect(screen.getByText(TARGET_GONE)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Bob/ }));
    expect(screen.queryByText(TARGET_GONE)).not.toBeInTheDocument();
});

it("reports a colleague's Assignment when none of the person's own can be swapped for it", () => {
    openComposer({ targetAssignmentId: "gone", assignments: [week1] });

    expect(screen.getByText(TARGET_GONE)).toBeInTheDocument();
    expect(screen.getByLabelText("1. Your Assignment")).toHaveValue("");
});

it("selects both Assignments of a link that is still valid", () => {
    openComposer({ assignmentId: "a3", targetAssignmentId: "b2", assignments: [week1, week3], options: optionsOf("a3") });

    expect(screen.getByLabelText("1. Your Assignment")).toHaveValue("a3");
    expect(screen.getByRole("button", { name: /Bob/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText(SOURCE_GONE)).not.toBeInTheDocument();
    expect(screen.queryByText(TARGET_GONE)).not.toBeInTheDocument();
});

it("does not render the candidates while a reason is typed", async () => {
    const user = userEvent.setup();
    const options = optionsOf("a1");
    let reads = 0;
    Object.defineProperty(options.swapTargets[0], "personName", { get: () => (reads++, "Bob") });
    openComposer({ assignmentId: "a1", assignments: [week1], options });
    expect(reads).toBeGreaterThan(0);

    reads = 0;
    await user.type(screen.getByLabelText("Reason (optional)"), "Out of town");
    expect(screen.getByText("11/200")).toBeInTheDocument();
    expect(reads).toBe(0);
});

it("sends what was chosen and typed, opens the request, and reports nothing missing meanwhile", async () => {
    const user = userEvent.setup();
    vi.mocked(createSwapAction).mockResolvedValueOnce({ ok: true, data: { id: "r1" } });
    const { rerender } = openComposer({ assignmentId: "a1", assignments: [week1], options: optionsOf("a1") });
    await user.click(screen.getByRole("button", { name: /Bob/ }));
    await user.type(screen.getByLabelText("Reason (optional)"), " Out of town ");
    await user.click(screen.getByRole("button", { name: "Send request" }));

    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith("/central/swaps?request=r1"));
    expect(createSwapAction).toHaveBeenCalledExactlyOnceWith("c1", {
        kind: "swap",
        requesterAssignmentId: "a1",
        requesterSchedulePublishedAt: PUBLISHED,
        targetAssignmentId: "b2",
        targetSchedulePublishedAt: PUBLISHED,
        reason: "Out of town",
    });
    // The action's own refresh brings the page without the Assignment just offered, before the request opens
    rerender(composer({ assignments: [] }));
    expect(screen.queryByText(SOURCE_GONE)).not.toBeInTheDocument();
    expect(screen.queryByText(NOTHING_TO_OFFER)).not.toBeInTheDocument();
});

it("keeps the request being written when there is no connection", async () => {
    const user = userEvent.setup();
    vi.mocked(createSwapAction).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    openComposer({ assignmentId: "a1", targetAssignmentId: "b2", assignments: [week1], options: optionsOf("a1") });
    await user.type(screen.getByLabelText("Reason (optional)"), "Out of town");
    await user.click(screen.getByRole("button", { name: "Send request" }));

    expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
    expect(screen.getByLabelText("Reason (optional)")).toHaveValue("Out of town");
    expect(createSwapAction).toHaveBeenCalledOnce();
});

it("stops loading the options when there is no connection", async () => {
    vi.mocked(loadSwapOptionsAction).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    openComposer({ assignmentId: "a1", assignments: [week1, week3], options: optionsOf("a1") });
    await userEvent.selectOptions(screen.getByLabelText("1. Your Assignment"), "a3");

    expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
    expect(screen.queryByText("Loading eligible options...")).not.toBeInTheDocument();
});
