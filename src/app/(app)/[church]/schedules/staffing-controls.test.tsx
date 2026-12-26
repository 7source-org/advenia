import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { addAssignmentAction, moveAssignmentAction, removeAssignmentAction, searchSchedulePeopleAction } from "./actions";
import { AddPerson, AssignmentControls } from "./staffing-controls";

vi.mock("./actions", () => ({
    addAssignmentAction: vi.fn(),
    moveAssignmentAction: vi.fn(),
    removeAssignmentAction: vi.fn(),
    searchSchedulePeopleAction: vi.fn(),
}));

const controls = { churchId: "c1", schedule: { serviceId: "s1", ministryId: "m1" }, version: "v1" };
const lost = new TypeError("Failed to fetch");
type Found = Extract<Awaited<ReturnType<typeof searchSchedulePeopleAction>>, { ok: true }>["data"];
const candidates = {
    candidates: {
        data: [{ personId: "p1", name: "Ana Lima", photo: null, state: "available", conflicts: [], serving: true }],
        pagination: { page: 1, pageSize: 20, total: 1 },
    },
    details: {},
} as unknown as Found;

// sonner keeps its toasts between renders
afterEach(() => void toast.dismiss());

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(searchSchedulePeopleAction).mockResolvedValue({ ok: true, data: candidates });
});

it("keeps the people found when adding one of them loses the connection", async () => {
    vi.mocked(addAssignmentAction).mockRejectedValueOnce(lost);
    const user = userEvent.setup();
    renderWithIntl(
        <>
            <AddPerson {...controls} country="BR" positionId="keyboard" positionName="Keyboard" />
            <Toaster />
        </>,
    );
    await user.click(screen.getByRole("button", { name: "Add person Keyboard" }));
    const dialog = await screen.findByRole("dialog", { name: "Add person to Keyboard" });
    const add = await within(dialog).findByRole("button", { name: /Ana Lima/ });
    // The people show a moment before the search ends, and until then the button ignores the click
    await waitFor(() => expect(add).toBeEnabled());
    await user.click(add);

    expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: /Ana Lima/ })).toBeEnabled());
    expect(addAssignmentAction).toHaveBeenCalledOnce();
});

it("keeps the Assignment and says why when moving it loses the connection", async () => {
    vi.mocked(moveAssignmentAction).mockRejectedValueOnce(lost);
    renderWithIntl(
        <>
            <AssignmentControls
                {...controls}
                assignmentId="a1"
                personName="Ana Lima"
                positionName="Keyboard"
                destinations={[{ positionId: "0198c0de-0000-7000-8000-000000000001", name: "Vocals" }]}
            />
            <Toaster />
        </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Move Ana Lima" }));

    expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Move Ana Lima" })).toBeEnabled());
    expect(moveAssignmentAction).toHaveBeenCalledOnce();
});

it("shows loading, then an error with Try again when finding candidates fails", async () => {
    let resolveFirst!: (value: Awaited<ReturnType<typeof searchSchedulePeopleAction>>) => void;
    vi.mocked(searchSchedulePeopleAction)
        .mockReturnValueOnce(new Promise((resolve) => (resolveFirst = resolve)))
        .mockResolvedValueOnce({ ok: true, data: candidates });
    const user = userEvent.setup();
    renderWithIntl(<AddPerson {...controls} country="BR" positionId="keyboard" positionName="Keyboard" />);

    await user.click(screen.getByRole("button", { name: "Add person Keyboard" }));
    const dialog = await screen.findByRole("dialog", { name: "Add person to Keyboard" });
    expect(within(dialog).getByText("Please wait…")).toBeInTheDocument();

    resolveFirst({ ok: false, error: "No connection. Try again.", code: "NO_CONNECTION" });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("No connection. Try again.");

    await user.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await within(dialog).findByText("Ana Lima")).toBeInTheDocument();
    expect(within(dialog).getByRole("status")).toHaveTextContent("1 person found.");
});

it("can be closed while searching and ignores late answers", async () => {
    let resolveLate!: (value: Awaited<ReturnType<typeof searchSchedulePeopleAction>>) => void;
    vi.mocked(searchSchedulePeopleAction)
        .mockReturnValueOnce(new Promise((resolve) => (resolveLate = resolve)))
        .mockResolvedValueOnce({ ok: true, data: candidates });
    const user = userEvent.setup();
    renderWithIntl(<AddPerson {...controls} country="BR" positionId="keyboard" positionName="Keyboard" />);

    await user.click(screen.getByRole("button", { name: "Add person Keyboard" }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    resolveLate({ ok: false, error: "Stale error" });
    await new Promise((resolve) => setTimeout(resolve));

    await user.click(screen.getByRole("button", { name: "Add person Keyboard" }));
    expect(await screen.findByText("Ana Lima")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("cannot be closed while assigning a person", async () => {
    let resolveAssign!: (value: Awaited<ReturnType<typeof addAssignmentAction>>) => void;
    vi.mocked(addAssignmentAction).mockReturnValueOnce(new Promise((resolve) => (resolveAssign = resolve)));
    const user = userEvent.setup();
    renderWithIntl(<AddPerson {...controls} country="BR" positionId="keyboard" positionName="Keyboard" />);

    await user.click(screen.getByRole("button", { name: "Add person Keyboard" }));
    const dialog = await screen.findByRole("dialog", { name: "Add person to Keyboard" });
    await user.click(await within(dialog).findByRole("button", { name: /Ana Lima/ }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    resolveAssign({ ok: true, data: undefined });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

it("asks with the person and Position when removing, and focuses the Position title once removed", async () => {
    vi.mocked(removeAssignmentAction).mockResolvedValueOnce({ ok: true, data: undefined });
    const user = userEvent.setup();
    const heading = "Keyboard";
    const { rerender } = renderWithIntl(
        <section aria-labelledby="pos-keyboard">
            <h2 id="pos-keyboard">{heading}</h2>
            <AssignmentControls
                {...controls}
                assignmentId="a1"
                personName="Ana Lima"
                positionName={heading}
                destinations={[{ positionId: "0198c0de-0000-7000-8000-000000000001", name: "Vocals" }]}
            />
        </section>,
    );

    await user.click(screen.getByRole("button", { name: "Remove Ana Lima" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Ana Lima");
    expect(dialog).toHaveTextContent("Keyboard");

    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    rerender(
        <section aria-labelledby="pos-keyboard">
            <h2 id="pos-keyboard">{heading}</h2>
        </section>,
    );

    await waitFor(() => expect(screen.getByRole("heading", { name: "Keyboard" })).toHaveFocus());
});

it("keeps focus on Move after moving an Assignment to another Position", async () => {
    vi.mocked(moveAssignmentAction).mockResolvedValueOnce({ ok: true, data: undefined });
    const user = userEvent.setup();
    const [fromPosition, toPosition] = ["Keyboard", "Vocals"];
    const { rerender } = renderWithIntl(
        <section aria-labelledby="pos-keyboard">
            <h2 id="pos-keyboard">{fromPosition}</h2>
            <AssignmentControls
                key="vocals"
                {...controls}
                assignmentId="a1"
                personName="Ana Lima"
                positionName={fromPosition}
                destinations={[{ positionId: "0198c0de-0000-7000-8000-000000000001", name: toPosition }]}
            />
        </section>,
    );

    await user.click(screen.getByRole("button", { name: "Move Ana Lima" }));
    await waitFor(() => expect(moveAssignmentAction).toHaveBeenCalledOnce());
    rerender(
        <section aria-labelledby="pos-vocals">
            <h2 id="pos-vocals">{toPosition}</h2>
            <AssignmentControls
                key="keyboard"
                {...controls}
                assignmentId="a1"
                personName="Ana Lima"
                positionName={toPosition}
                destinations={[{ positionId: "0198c0de-0000-7000-8000-000000000000", name: fromPosition }]}
            />
        </section>,
    );

    expect(screen.getByRole("button", { name: "Move Ana Lima" })).toHaveFocus();
});
