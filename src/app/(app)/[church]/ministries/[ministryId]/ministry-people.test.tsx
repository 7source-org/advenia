import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import messages from "../../../../../../messages/en.json";
import { removeMinistryLeaderAction, removeMinistryPersonAction, updateMinistryPersonPositionsAction } from "../actions";
import { LeadersList } from "./leaders-list";
import { LeaveMinistry } from "./leave-ministry";
import type { LeaderRow, ServingRow } from "./ministry-page-rows";
import { PositionDialog } from "./position-dialog";
import { ServingList } from "./serving-list";
// Loaded on demand: here beforehand, so that no test waits for it to compile
import "./person-positions-form";
import "./position-form";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh }),
    usePathname: () => "/central/ministries/m1",
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../actions", () => ({
    removeMinistryLeaderAction: vi.fn(),
    removeMinistryPersonAction: vi.fn(),
    updateMinistryPersonPositionsAction: vi.fn(),
}));
vi.mock("./position-actions", () => ({ savePositionAction: vi.fn(), archivePositionAction: vi.fn() }));

const ids = { churchId: "c1", ministryId: "m1", ministryName: "Music" };
const piano = { id: "piano", name: "Piano" };
const voice = { id: "voice", name: "Voice" };

const leader = (name: string, more: Partial<LeaderRow> = {}): LeaderRow => ({
    id: name,
    name,
    photo: null,
    minor: false,
    self: false,
    ...more,
});
const serving = (name: string, more: Partial<ServingRow> = {}): ServingRow => ({
    ...leader(name),
    ...{ active: true, phone: null, email: null, allPositions: true, positions: [], withoutPosition: false, version: "v1" },
    ...more,
});

const page = (ui: ReactElement) => (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <h1>{ids.ministryName}</h1>
        <section aria-labelledby="title">
            <h2 id="title">{messages.Ministries.peopleTitle}</h2>
            {ui}
        </section>
    </NextIntlClientProvider>
);
const list = (...rows: ServingRow[]) =>
    page(
        <ServingList
            {...ids}
            titleId="title"
            rows={rows}
            pagination={{ page: 1, pageSize: 20, total: rows.length }}
            emptyMessage="Nobody"
            canManage
            positions={[piano, voice]}
        />,
    );
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => vi.resetAllMocks());

it("asks about the person whose button was pressed, removes them and leaves the focus on the list's title", async () => {
    const user = userEvent.setup();
    const { rerender } = render(list(serving("Ana"), serving("Bia")));
    // The page is read again before the answer arrives
    vi.mocked(removeMinistryPersonAction).mockImplementation(async () => {
        rerender(list(serving("Bia")));
        return { ok: true, data: undefined };
    });

    await user.click(button("Remove Bia from this Ministry"));
    await user.click(within(screen.getByRole("alertdialog", { name: "Remove Bia from Music?" })).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(button("Remove Bia from this Ministry")).toHaveFocus());

    await user.click(button("Remove Ana from this Ministry"));
    await user.click(
        within(screen.getByRole("alertdialog", { name: "Remove Ana from Music?" })).getByRole("button", { name: "Remove person" }),
    );
    await waitFor(() => expect(screen.getByRole("heading", { name: "People" })).toHaveFocus());
    expect(removeMinistryPersonAction).toHaveBeenCalledExactlyOnceWith("c1", "m1", "Ana");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("keeps the focus on the title when the last person of the list is removed", async () => {
    const user = userEvent.setup();
    const { rerender } = render(list(serving("Ana")));
    vi.mocked(removeMinistryPersonAction).mockImplementation(async () => {
        rerender(list());
        return { ok: true, data: undefined };
    });
    await user.click(button("Remove Ana from this Ministry"));
    await user.click(button("Remove person"));
    expect(await screen.findByText("Nobody")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", { name: "People" })).toHaveFocus());
});

it("edits each person's own Positions in the one dialog, with the version it opened with", async () => {
    vi.mocked(updateMinistryPersonPositionsAction).mockResolvedValue({ ok: true, data: undefined });
    const user = userEvent.setup();
    const { rerender } = render(
        list(serving("Ana", { allPositions: false, positions: [piano], version: "a1" }), serving("Bia", { version: "b1" })),
    );

    await user.click(button("Edit Positions for Ana"));
    const dialog = await screen.findByRole("dialog", { name: "Positions for Ana" });
    expect(await within(dialog).findByRole("checkbox", { name: "Piano" })).toBeChecked();
    // Someone else changed it meanwhile
    rerender(list(serving("Ana", { version: "a2" }), serving("Bia", { version: "b1" })));
    await user.click(within(dialog).getByRole("checkbox", { name: "Voice" }));
    await user.click(within(dialog).getByRole("button", { name: "Save Positions" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(updateMinistryPersonPositionsAction).toHaveBeenLastCalledWith(
        ...["c1", "m1", "Ana", { allPositions: false, positionIds: ["piano", "voice"] }, "a1"],
    );
    await waitFor(() => expect(button("Edit Positions for Ana")).toHaveFocus());

    await user.click(button("Edit Positions for Bia"));
    const next = await screen.findByRole("dialog", { name: "Positions for Bia" });
    expect(await within(next).findByRole("radio", { name: /Any Position/ })).toBeChecked();
    await user.click(within(next).getByRole("button", { name: "Save Positions" }));
    await waitFor(() =>
        expect(updateMinistryPersonPositionsAction).toHaveBeenLastCalledWith("c1", "m1", "Bia", { allPositions: true }, "b1"),
    );
});

it("keeps the Positions chosen when someone else saved first, and loads theirs from the page after asking", async () => {
    vi.mocked(updateMinistryPersonPositionsAction).mockResolvedValue({ ok: false, code: "STALE_RESOURCE", error: "Changed" });
    const user = userEvent.setup();
    const { rerender } = render(list(serving("Ana", { allPositions: false, positions: [piano], version: "a1" })));
    refresh.mockImplementation(() => rerender(list(serving("Ana", { version: "a2" }))));

    await user.click(button("Edit Positions for Ana"));
    await user.click(await screen.findByRole("checkbox", { name: "Voice" }));
    await user.click(button("Save Positions"));
    await user.click(await screen.findByRole("button", { name: "Load the current version" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.getByRole("radio", { name: /Any Position/ })).toBeChecked());

    await user.click(button("Save Positions"));
    await waitFor(() =>
        expect(updateMinistryPersonPositionsAction).toHaveBeenLastCalledWith("c1", "m1", "Ana", { allPositions: true }, "a2"),
    );
});

it("offers to remove the other leaders and, to oneself, to step down", async () => {
    vi.mocked(removeMinistryLeaderAction).mockResolvedValue({ ok: true, data: undefined });
    const user = userEvent.setup();
    render(
        page(
            <LeadersList
                {...ids}
                titleId="title"
                rows={[leader("Ana", { self: true }), leader("Bia")]}
                pagination={{ page: 1, pageSize: 20, total: 2 }}
                canManage
            />,
        ),
    );
    await user.click(button("Remove Bia as leader"));
    await user.click(
        within(screen.getByRole("alertdialog", { name: "Remove Bia as leader of Music?" })).getByRole("button", { name: "Remove leader" }),
    );
    await waitFor(() => expect(removeMinistryLeaderAction).toHaveBeenLastCalledWith("c1", "m1", "Bia"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    expect(screen.queryByRole("button", { name: "Remove Ana as leader" })).not.toBeInTheDocument();
    await user.click(button("Step down"));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Step down" }));
    await waitFor(() => expect(removeMinistryLeaderAction).toHaveBeenLastCalledWith("c1", "m1", "Ana"));
});

it("leaving takes the button away and leaves the focus on the page's title", async () => {
    const user = userEvent.setup();
    const header = (stillServing: boolean) => page(<LeaveMinistry {...ids} personId="Ana" serving={stillServing} />);
    const { rerender } = render(header(true));
    vi.mocked(removeMinistryPersonAction).mockImplementation(async () => {
        rerender(header(false));
        return { ok: true, data: undefined };
    });
    await user.click(button("Leave this Ministry"));
    await user.click(button("Leave Ministry"));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Music" })).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Leave this Ministry" })).not.toBeInTheDocument();
});

it("names the Position in the button that edits it and in the dialog's title", async () => {
    const user = userEvent.setup();
    render(page(<PositionDialog churchId="c1" ministryId="m1" current={{ ...piano, defaultCoverage: 2, version: "v1" }} />));
    await user.click(button("Edit Position Piano"));
    const dialog = await screen.findByRole("dialog", { name: "Edit Position Piano" });
    expect(await within(dialog).findByLabelText("Default coverage")).toHaveValue(2);
});
