import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { searchPeopleCandidatesAction } from "../actions";
import { PersonPickerDialog } from "./person-picker-dialog";
// Loaded on demand: here beforehand, so that no test waits for it to compile
import "./person-picker-form";

vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../actions", () => ({
    addMinistryPersonAction: vi.fn(),
    nameMinistryLeaderAction: vi.fn(),
    searchLeaderCandidatesAction: vi.fn(),
    searchPeopleCandidatesAction: vi.fn(),
}));

type Answer = Awaited<ReturnType<typeof searchPeopleCandidatesAction>>;

const search = vi.mocked(searchPeopleCandidatesAction);
const found = (...names: string[]): Answer => ({ ok: true, data: names.map((name) => ({ id: name, name, photo: null, minor: false })) });
const searched = () => search.mock.calls.map(([, , text]) => text);
const names = () => screen.queryAllByRole("option").map((option) => option.textContent);
/** Longer than the pause before a search: what was not sent by now never is */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 400)));

async function openPicker(user = userEvent.setup()) {
    await user.click(screen.getByRole("button", { name: "Add person" }));
    await user.click(await screen.findByRole("combobox", { name: "Person" }));
    return user;
}

beforeEach(() => {
    search.mockReset();
    search.mockImplementation(async (_church, _ministry, text) =>
        found(...["Ana Lima", "Bruno Reis"].filter((name) => name.toLowerCase().includes(text.toLowerCase()))),
    );
    renderWithIntl(<PersonPickerDialog kind="person" churchId="c1" ministryId="m1" ministryName="Music" />);
});

it("sends no search for the person chosen, and one when the field is cleared", async () => {
    const user = await openPicker();
    await user.type(screen.getByRole("combobox"), "ana");
    await waitFor(() => expect(names()).toEqual([expect.stringContaining("Ana Lima")]));
    search.mockClear();

    await user.click(screen.getByRole("option", { name: /Ana Lima/ }));
    await settle();
    expect(screen.getByRole("combobox")).toHaveValue("Ana Lima");
    expect(searched()).toEqual([]);

    await user.clear(screen.getByRole("combobox"));
    await settle();
    expect(searched()).toContain("");
});

it("shows the results of the last text typed when an earlier answer arrives after it", async () => {
    const user = await openPicker();
    await waitFor(() => expect(names()).toHaveLength(2));
    const answers = new Map<string, (answer: Answer) => void>();
    search.mockImplementation((_church, _ministry, text) => new Promise((resolve) => answers.set(text, resolve)));

    await user.type(screen.getByRole("combobox"), "an");
    await waitFor(() => expect(answers.has("an")).toBe(true));
    await user.type(screen.getByRole("combobox"), "a");
    await waitFor(() => expect(answers.has("ana")).toBe(true));
    await act(async () => answers.get("ana")!(found("Ana Lima")));
    await act(async () => answers.get("an")!(found("Ana Lima", "Daniel Souza")));

    expect(names()).toEqual([expect.stringContaining("Ana Lima")]);
});

it.each([
    ["refused", () => search.mockResolvedValueOnce({ ok: false, error: "Too many requests" }), "Too many requests"],
    ["lost", () => search.mockRejectedValueOnce(new TypeError("Failed to fetch")), "No connection. Try again."],
])("tells a %s search from nobody found, without old results, and tries it again", async (_, fail, message) => {
    const user = await openPicker();
    await waitFor(() => expect(names()).toHaveLength(2));
    fail();
    await user.type(screen.getByRole("combobox"), "ana");

    expect(await screen.findByText(message, { exact: false })).toBeInTheDocument();
    expect(names()).toEqual([]);
    expect(screen.queryByText(/No one found/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(names()).toEqual([expect.stringContaining("Ana Lima")]));
    expect(searched().slice(-2)).toEqual(["ana", "ana"]);
    expect(screen.getByRole("combobox")).toHaveValue("ana");
    expect(screen.getByRole("combobox")).toHaveFocus();
});

it("starts empty when opened again", async () => {
    const user = await openPicker();
    await waitFor(() => expect(names()).toHaveLength(2));
    await user.keyboard("{Escape}{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    search.mockImplementation(() => new Promise(() => {}));
    await openPicker(user);
    expect(await screen.findByText("Searching…")).toBeInTheDocument();
    expect(names()).toEqual([]);
});

it('reaches "Try again" with the keyboard alone', async () => {
    const user = await openPicker();
    await waitFor(() => expect(names()).toHaveLength(2));
    search.mockResolvedValueOnce({ ok: false, error: "Too many requests" });
    await user.type(screen.getByRole("combobox"), "ana");
    const again = await screen.findByRole("button", { name: "Try again" });
    await user.tab();
    expect(again).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(names()).toEqual([expect.stringContaining("Ana Lima")]));
    expect(screen.getByRole("combobox")).toHaveFocus();
});
