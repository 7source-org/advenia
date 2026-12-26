import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { addAssignmentAction, moveAssignmentAction, searchSchedulePeopleAction } from "./actions";
import { AddPerson, AssignmentControls } from "./staffing-controls";

vi.mock("./actions", () => ({
    addAssignmentAction: vi.fn(),
    moveAssignmentAction: vi.fn(),
    removeAssignmentAction: vi.fn(),
    searchSchedulePeopleAction: vi.fn(),
}));

const controls = { churchId: "c1", country: "BR", schedule: { serviceId: "s1", ministryId: "m1" }, version: "v1" };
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
            <AddPerson {...controls} positionId="keyboard" />
            <Toaster />
        </>,
    );
    await user.click(screen.getByRole("button", { name: "Add person" }));
    const dialog = await screen.findByRole("dialog");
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
                assignment={{ id: "a1" } as Parameters<typeof AssignmentControls>[0]["assignment"]}
                destinations={[{ positionId: "0198c0de-0000-7000-8000-000000000001", name: "Vocals" }]}
            />
            <Toaster />
        </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Move" }));

    expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Move" })).toBeEnabled());
    expect(moveAssignmentAction).toHaveBeenCalledOnce();
});

it("shows loading, then an error with Try again when finding candidates fails", async () => {
    let resolveFirst!: (value: Awaited<ReturnType<typeof searchSchedulePeopleAction>>) => void;
    vi.mocked(searchSchedulePeopleAction)
        .mockReturnValueOnce(new Promise((resolve) => (resolveFirst = resolve)))
        .mockResolvedValueOnce({ ok: true, data: candidates });
    const user = userEvent.setup();
    renderWithIntl(<AddPerson {...controls} positionId="keyboard" />);

    await user.click(screen.getByRole("button", { name: "Add person" }));
    const dialog = await screen.findByRole("dialog");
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
    renderWithIntl(<AddPerson {...controls} positionId="keyboard" />);

    await user.click(screen.getByRole("button", { name: "Add person" }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    resolveLate({ ok: false, error: "Stale error" });
    await new Promise((resolve) => setTimeout(resolve));

    await user.click(screen.getByRole("button", { name: "Add person" }));
    expect(await screen.findByText("Ana Lima")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("cannot be closed while assigning a person", async () => {
    let resolveAssign!: (value: Awaited<ReturnType<typeof addAssignmentAction>>) => void;
    vi.mocked(addAssignmentAction).mockReturnValueOnce(new Promise((resolve) => (resolveAssign = resolve)));
    const user = userEvent.setup();
    renderWithIntl(<AddPerson {...controls} positionId="keyboard" />);

    await user.click(screen.getByRole("button", { name: "Add person" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: /Ana Lima/ }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    resolveAssign({ ok: true, data: undefined });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});
