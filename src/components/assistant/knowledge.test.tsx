import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { searchKnowledgePeopleAction } from "@/app/(app)/[church]/knowledge/actions";
import { renderWithIntl } from "@test/helpers/render";
import { Knowledge } from "./knowledge";

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
    usePathname: () => "/central/knowledge",
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/(app)/[church]/knowledge/actions", () => ({ searchKnowledgePeopleAction: vi.fn() }));

const updatedAt = "2028-01-01T10:00:00.000Z";
const category = { id: "c1", title: "Council", updatedAt };
const source = {
    id: "s1",
    title: "Bulletin",
    categoryId: "c1",
    visibility: "church",
    published: false,
    priority: 0,
    status: "ready",
    approval: "pending",
    url: "https://example.org/",
    fetchedAt: null,
    fetchError: null,
    file: false,
    updatedAt,
};
const delegate = { id: "d1", name: "Mia", categoryId: "c1", mode: "approval", updatedAt };
const page = <T,>(data: T[]) => ({ data, pagination: { page: 1, pageSize: 10, total: data.length } });
const app = (change = {}) => (
    <Knowledge
        {...({
            churchId: "church",
            categories: page([category]),
            choices: [category],
            sources: page([{ ...source, ...change }]),
            delegates: [delegate],
            sort: "updatedAt:desc",
            ministries: [],
        } as unknown as ComponentProps<typeof Knowledge>)}
    />
);

/** What was sent, held until `answer` */
let writes: { url: string; body: unknown }[] = [];
let answer: () => Promise<void>;
beforeEach(() => {
    writes = [];
    const held = new Promise<void>((resolve) => (answer = () => act(async () => resolve())));
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
        writes.push({ url, body: init.body && JSON.parse(init.body as string) });
        await held;
        return Response.json({});
    });
});
afterEach(() => vi.unstubAllGlobals());

it("approves a change once, and leaves the focus on the source's first action when there is nothing else to approve", async () => {
    const { rerender } = renderWithIntl(app());
    await userEvent.dblClick(screen.getByRole("button", { name: "Approve Bulletin" }));
    expect(screen.getByRole("button", { name: "Please wait…" })).toHaveFocus();
    await answer();
    expect(writes).toHaveLength(1);
    rerender(app({ approval: "approved" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit Bulletin" })).toHaveFocus());
});

it("reads a page again once", async () => {
    renderWithIntl(app());
    await userEvent.dblClick(screen.getByRole("button", { name: "Read Bulletin again" }));
    await answer();
    expect(writes).toHaveLength(1);
    expect(await screen.findByRole("button", { name: "Read Bulletin again" })).toHaveFocus();
});

it("changes how someone publishes once, showing the choice meanwhile", async () => {
    renderWithIntl(app());
    const mode = () => screen.getByRole("combobox", { name: /Mia/ });
    const before = mode().textContent;
    await userEvent.click(mode());
    const other = (await screen.findAllByRole("option")).find((option) => option.textContent !== before)!;
    const name = other.textContent!;
    await userEvent.click(other);
    await waitFor(() => expect(mode()).toHaveTextContent(name));
    expect(mode()).toHaveAttribute("aria-readonly", "true");
    await answer();
    expect(writes.map(({ body }) => body)).toEqual([{ mode: "direct" }]);
});

it("returns the focus to the search after removing a person chosen for a source", async () => {
    vi.mocked(searchKnowledgePeopleAction).mockResolvedValue({ ok: true, data: [{ id: "p1", name: "Davi Rocha" }] } as never);
    renderWithIntl(app());
    await userEvent.click(screen.getByRole("button", { name: "New source" }));
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.click(dialog.getByRole("combobox", { name: "Who can read this source?" }));
    await userEvent.click(await screen.findByRole("option", { name: "Specific people" }));
    const search = await dialog.findByPlaceholderText("Type a name…");
    await userEvent.type(search, "Davi");
    await userEvent.click(await screen.findByRole("option", { name: "Davi Rocha" }));
    await userEvent.click(await dialog.findByRole("button", { name: "Remove Davi Rocha" }));
    expect(dialog.queryByRole("button", { name: "Remove Davi Rocha" })).not.toBeInTheDocument();
    expect(search).toHaveFocus();
});
