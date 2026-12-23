import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import type { ActionResult } from "@/lib/action";
import { searchPeopleAction } from "./actions";
import { PeopleList } from "./people-list";
import type { PeoplePage, PersonRow } from "./person-view";

vi.mock("next/navigation", async (importOriginal) => ({
    ...(await importOriginal<typeof import("next/navigation")>()),
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
    usePathname: () => "/central/people",
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./actions", () => ({ searchPeopleAction: vi.fn() }));

const search = vi.mocked(searchPeopleAction);

const pageOf = (...names: string[]): PeoplePage => ({
    rows: names.map((name): PersonRow => ({
        id: name,
        name,
        photo: null,
        churchOffice: null,
        contact: null,
        ministries: [],
        active: true,
        guest: false,
        minor: false,
    })),
    pagination: { page: 1, pageSize: 20, total: names.length },
    counts: { active: names.length, guests: 0, "no-ministry": 0, inactive: 0, "consent-pending": 0, "removal-scheduled": 0 },
});

const query = { filter: "active", sort: "name:asc", page: 1, pageSize: 20 } as const;
const list = (page = pageOf("Ana", "Bruno", "Carla"), filter: "active" | "guests" = "active") => (
    <PeopleList churchId="c1" list={page} query={filter === "active" ? query : { ...query, filter }} ministries={[]} />
);
const people = () =>
    within(screen.getByRole("table"))
        .queryAllByRole("link")
        .map((link) => link.textContent);

/** Searches whose answers the test gives when it wants, in the order they were asked. */
function heldAnswers() {
    const answers: ((result: ActionResult<PeoplePage>) => void)[] = [];
    search.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    return (index: number, ...names: string[]) => act(async () => answers[index]!({ ok: true, data: pageOf(...names) }));
}

async function type(text: string) {
    const user = userEvent.setup();
    const box = screen.getByRole("searchbox", { name: "Search people" });
    await user.clear(box);
    await user.type(box, `${text}{Enter}`);
    return user;
}

beforeEach(() => {
    search.mockReset();
});

it("ignores an answer that arrives after a newer search", async () => {
    const answer = heldAnswers();
    renderWithIntl(list());
    await type("an");
    await type("bru");
    await answer(1, "Bruno");
    await answer(0, "Ana");
    expect(people()).toEqual([expect.stringContaining("Bruno")]);
    expect(screen.getByRole("link", { name: /^Active ?1$/ })).toBeInTheDocument();
});

it("searches again with the same text when the filter changes, and shows everyone once the text is cleared", async () => {
    const answer = heldAnswers();
    const { rerender } = renderWithIntl(list());
    await type("ana");
    await answer(0, "Ana");
    rerender(list(pageOf("Bruno", "Davi"), "guests"));
    expect(search).toHaveBeenLastCalledWith("c1", expect.objectContaining({ search: "ana", filter: "guests" }));
    await answer(1);
    expect(screen.getByText("No one matches this search.")).toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveValue("ana");

    await userEvent.clear(screen.getByRole("searchbox"));
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(people()).toHaveLength(2);
    expect(search).toHaveBeenCalledTimes(2);
});

it.each([
    ["refused", () => search.mockResolvedValueOnce({ ok: false, error: "Too many requests" }), "Too many requests"],
    ["lost", () => search.mockRejectedValueOnce(new TypeError("Failed to fetch")), "No connection. Try again."],
])("says that a %s search failed, keeps the text and tries again", async (_, fail, message) => {
    fail();
    renderWithIntl(list());
    const user = await type("ana");
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    // Neither everyone nor their numbers pass for the answer
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Active" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveValue("ana");

    search.mockResolvedValueOnce({ ok: true, data: pageOf("Ana") });
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(people()).toEqual([expect.stringContaining("Ana")]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
