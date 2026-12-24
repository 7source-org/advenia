import { screen, waitFor, within } from "@testing-library/react";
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

const SWAP_STEP = "3. Choose a colleague's Assignment";
const NO_SWAP = "Nobody in this Ministry has an Assignment you can swap for this one.";

const composer = (initial: Partial<ComposerData>) => (
    <SwapComposer
        churchId="c1"
        churchSlug="central"
        initial={{ kind: "swap", assignmentId: null, targetAssignmentId: null, assignments: [], options: null, ...initial }}
    />
);

const assignmentField = () => screen.getByRole("combobox", { name: "1. Your Assignment" });

async function chooseAssignment(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
    await user.click(assignmentField());
    await user.click(await screen.findByRole("option", { name }));
}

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

    await chooseAssignment(user, /Week 3/);
    expect(await screen.findByRole("button", { name: /Bob/ })).toBeInTheDocument();
    expect(loadSwapOptionsAction).toHaveBeenCalledExactlyOnceWith("c1", "a3");
});

it("says that the chosen Assignment can no longer be swapped and selects no other in its place", async () => {
    const user = userEvent.setup();
    openComposer({ assignmentId: "a1", assignments: [week3] });

    expect(screen.getByText(SOURCE_GONE)).toBeInTheDocument();
    expect(assignmentField()).toHaveTextContent("Choose an Assignment");
    expect(loadSwapOptionsAction).not.toHaveBeenCalled();

    await chooseAssignment(user, /Week 3/);
    expect(await screen.findByRole("button", { name: /Bob/ })).toBeInTheDocument();
    expect(screen.queryByText(SOURCE_GONE)).not.toBeInTheDocument();
});

it("says so when there is nothing at all to offer", () => {
    openComposer({ kind: "handover", assignmentId: "a1" });

    expect(screen.getByText(SOURCE_GONE)).toBeInTheDocument();
    expect(screen.getByText(NOTHING_TO_OFFER)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send request" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to requests" })).toHaveAttribute("href", "/central/swaps");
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
    expect(assignmentField()).toHaveTextContent("Choose an Assignment");
});

it("selects both Assignments of a link that is still valid", () => {
    openComposer({ assignmentId: "a3", targetAssignmentId: "b2", assignments: [week1, week3], options: optionsOf("a3") });

    expect(assignmentField()).toHaveTextContent("Week 3");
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

it("says in place that the options could not be read, never that there is nobody, and tries again", async () => {
    const user = userEvent.setup();
    vi.mocked(loadSwapOptionsAction).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    openComposer({ assignmentId: "a1", assignments: [week1, week3], options: optionsOf("a1") });
    await chooseAssignment(user, /Week 3/);

    const step = screen.getByRole("group", { name: SWAP_STEP });
    expect(await within(step).findByRole("alert")).toHaveTextContent("No connection. Try again.");
    expect(screen.queryByText(NO_SWAP)).not.toBeInTheDocument();
    expect(screen.queryByText("Loading eligible options...")).not.toBeInTheDocument();

    await user.click(within(step).getByRole("button", { name: "Try again" }));
    expect(await within(step).findByRole("button", { name: /Bob/ })).toBeInTheDocument();
    expect(within(step).queryByRole("alert")).not.toBeInTheDocument();
    expect(loadSwapOptionsAction).toHaveBeenCalledTimes(2);
    // The button that had the focus is gone
    expect(step).toHaveFocus();
});

it("says so when there is truly nobody to ask", async () => {
    const user = userEvent.setup();
    openComposer({ assignmentId: "a1", assignments: [week1], options: { ...optionsOf("a1"), swapTargets: [], handoverRecipients: [] } });

    expect(screen.getByText(NO_SWAP)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Handover" }));
    expect(screen.getByText("Nobody else in this Ministry can take this Assignment.")).toBeInTheDocument();

    // Sending points at the reason, not at a choice that does not exist
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(screen.getByRole("group", { name: "3. Choose a colleague in this Ministry" })).toHaveFocus();
    expect(screen.queryByText("Choose who you want to ask before sending.")).not.toBeInTheDocument();
});

it("says what is missing at its step when sent without a colleague, until one is chosen", async () => {
    const user = userEvent.setup();
    openComposer({ assignmentId: "a1", assignments: [week1], options: optionsOf("a1") });
    const send = screen.getByRole("button", { name: "Send request" });
    expect(send).toBeEnabled();
    await user.click(send);

    const step = screen.getByRole("group", { name: SWAP_STEP });
    expect(step).toHaveFocus();
    expect(step).toHaveAccessibleDescription("Choose who you want to ask before sending.");
    expect(createSwapAction).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Bob/ }));
    expect(screen.queryByText("Choose who you want to ask before sending.")).not.toBeInTheDocument();
});

it("points at the Assignment when sent without one", async () => {
    const user = userEvent.setup();
    openComposer({ assignmentId: "a1", assignments: [week3] });
    await user.click(screen.getByRole("button", { name: "Send request" }));

    expect(assignmentField()).toHaveFocus();
    expect(assignmentField()).toBeInvalid();
    expect(assignmentField()).toHaveAccessibleDescription("Choose the Assignment you want to swap or hand over.");
    await chooseAssignment(user, /Week 3/);
    expect(assignmentField()).toBeValid();
});

it.each(["Cancel", "Back to requests"])("asks before %s discards a typed reason, and not once it is empty again", async (name) => {
    const user = userEvent.setup();
    openComposer({ assignmentId: "a1", assignments: [week1], options: optionsOf("a1") });
    const reason = screen.getByLabelText("Reason (optional)");
    const leave = screen.getByRole("link", { name });
    const followed = vi.fn((event: Event) => event.preventDefault());
    leave.addEventListener("click", followed);

    await user.type(reason, "Out");
    await user.click(leave);
    const question = await screen.findByRole("alertdialog", { name: "Discard the changes?" });
    expect(followed).not.toHaveBeenCalled();
    await user.click(within(question).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(reason).toHaveFocus());
    expect(reason).toHaveValue("Out");

    await user.clear(reason);
    await user.click(leave);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(followed).toHaveBeenCalledOnce();
});

it("ties the reason to its counter and hint, and keeps it out of the browser's suggestions", () => {
    openComposer({ assignmentId: "a1", assignments: [week1], options: optionsOf("a1") });
    const reason = screen.getByLabelText("Reason (optional)");
    expect(reason).toHaveAttribute("autocomplete", "off");
    expect(reason).toHaveAccessibleDescription(/0\/200.*Visible to your colleague/);
});
