import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { updateMinistryNoteAction } from "../actions";
import { MinistryNoteSection } from "./ministry-note-section";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh }),
}));
vi.mock("../actions", () => ({ updateMinistryNoteAction: vi.fn() }));

const save = vi.mocked(updateMinistryNoteAction);
const [V1, V2, V3] = ["2028-01-01T10:00:00.000Z", "2028-01-01T10:05:00.000Z", "2028-01-01T10:10:00.000Z"];

const section = (note: string | null, version: string) => (
    <MinistryNoteSection churchId="c1" ministryId="m1" note={note} version={version} canEdit />
);
const field = () => screen.getByLabelText("Note");
const press = (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(screen.getByRole("button", { name }));

async function write(user: ReturnType<typeof userEvent.setup>, text: string) {
    await user.clear(field());
    await user.type(field(), text);
}

beforeEach(() => {
    vi.resetAllMocks();
    save.mockResolvedValue({ ok: false, code: "STALE_RESOURCE", error: "Changed by someone else" });
});

it("shows a note changed by someone else when the page is read again, and saves over that one", async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(section("Arrive early.", V1));
    rerender(section("Bring water.", V2));
    expect(field()).toHaveValue("Bring water.");

    await write(user, "Bring a coat.");
    await press(user, "Save note");
    expect(save).toHaveBeenCalledExactlyOnceWith("c1", "m1", { note: "Bring a coat." }, V2);
});

it("keeps a note being written when the page is read again, and never saves over someone else's by accident", async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(section("Arrive early.", V1));
    refresh.mockImplementation(() => rerender(section("Bring water.", V3)));
    await write(user, "Bring a coat.");
    rerender(section("Bring water.", V2));
    expect(field()).toHaveValue("Bring a coat.");

    await press(user, "Save note");
    expect(save).toHaveBeenCalledExactlyOnceWith("c1", "m1", { note: "Bring a coat." }, V1);
    expect(await screen.findByRole("alert")).toHaveTextContent("What you wrote is still here");
    expect(field()).toHaveValue("Bring a coat.");

    await press(user, "Load the current version");
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(field()).toHaveValue("Bring water."));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await waitFor(() => expect(field()).toHaveFocus());

    await write(user, "Bring a hat.");
    await press(user, "Save note");
    expect(save).toHaveBeenLastCalledWith("c1", "m1", { note: "Bring a hat." }, V3);
});

it("saves a note being written after someone else changed only the rest of the Ministry", async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(section("Arrive early.", V1));
    await write(user, "Bring a coat.");
    rerender(section("Arrive early.", V2));
    await press(user, "Save note");
    expect(save).toHaveBeenCalledExactlyOnceWith("c1", "m1", { note: "Bring a coat." }, V2);
});

it("goes on from what was saved, and keeps what was typed while it saved", async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(section(null, V1));
    let answer!: (result: Awaited<ReturnType<typeof updateMinistryNoteAction>>) => void;
    save.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await write(user, " Bring a coat.");
    await press(user, "Save note");
    await user.type(field(), " And a hat.");
    // The page may have the saved note before the answer is handled
    rerender(section("Bring a coat.", V2));
    await act(async () => answer({ ok: true, data: { note: "Bring a coat.", version: V2 } }));
    expect(field()).toHaveValue(" Bring a coat. And a hat.");

    await press(user, "Save note");
    expect(save).toHaveBeenLastCalledWith("c1", "m1", { note: "Bring a coat. And a hat." }, V2);
});

it("asks before the tab closes only while the note is unsaved", async () => {
    const closing = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    const user = userEvent.setup();
    renderWithIntl(section(null, V1));
    await user.type(field(), "a");
    expect(closing()).toBe(true);
    await user.type(field(), "{Backspace}");
    expect(closing()).toBe(false);

    save.mockResolvedValueOnce({ ok: true, data: { note: "Keys", version: V2 } });
    await user.type(field(), "Keys");
    await press(user, "Save note");
    await waitFor(() => expect(closing()).toBe(false));
    expect(field()).toHaveValue("Keys");
});

it("explains beside the button when there are no changes to save", async () => {
    const user = userEvent.setup();
    renderWithIntl(section("Arrive early.", V1));
    expect(screen.getByRole("button", { name: "Save note" })).toBeDisabled();
    expect(screen.getByText("No changes to save.")).toBeInTheDocument();

    await user.type(field(), " Please.");
    expect(screen.getByRole("button", { name: "Save note" })).toBeEnabled();
    expect(screen.queryByText("No changes to save.")).not.toBeInTheDocument();
});
