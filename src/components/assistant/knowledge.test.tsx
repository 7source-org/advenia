import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchKnowledgePeopleAction } from "@/app/(app)/[church]/knowledge/actions";
import { renderWithIntl } from "@test/helpers/render";
import { AdministratorKnowledge } from "./administrator-knowledge";
import { EditorKnowledge } from "./editor-knowledge";
// Loaded on demand: here beforehand, so that no test waits for it to compile
import "./knowledge-source-form";

const { refresh, address } = vi.hoisted(() => ({ refresh: vi.fn(), address: { query: "" } }));
vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh }),
    usePathname: () => "/central/knowledge",
    useSearchParams: () => new URLSearchParams(address.query),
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
const usage = {
    documents: 0,
    storedBytes: 0,
    embeddingTokens: 0,
    quota: { documents: null, fileMegabytes: null, totalMegabytes: null, embeddingTokens: null },
};
const app = (change = {}, lists = {}) => (
    <AdministratorKnowledge
        {...({
            churchId: "church",
            categories: [category],
            categoryPage: page([category]),
            sources: page([{ ...source, ...change }]),
            delegates: [delegate],
            usage,
            sort: "updatedAt:desc",
            ministries: [],
            ...lists,
        } as unknown as ComponentProps<typeof AdministratorKnowledge>)}
    />
);
const editorApp = (change = {}, editor = {}) => (
    <EditorKnowledge
        {...({
            churchId: "church",
            categories: [category],
            sources: page([{ ...source, ...change }]),
            sort: "updatedAt:desc",
            ministries: [],
            modes: { c1: "direct" },
            choosesPeople: false,
            ...editor,
        } as unknown as ComponentProps<typeof EditorKnowledge>)}
    />
);

/** What was sent, held until `answer` */
let writes: { url: string; body: unknown }[] = [];
let answer: () => Promise<void>;
beforeEach(() => {
    refresh.mockReset();
    address.query = "";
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
    await userEvent.dblClick(screen.getByRole("button", { name: "Read again Bulletin" }));
    await answer();
    expect(writes).toHaveLength(1);
    expect(await screen.findByRole("button", { name: "Read again Bulletin" })).toHaveFocus();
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
    await userEvent.click(await dialog.findByRole("combobox", { name: "Who can read this source?" }));
    await userEvent.click(await screen.findByRole("option", { name: "Specific people" }));
    const search = await dialog.findByPlaceholderText("Type a name…");
    await userEvent.type(search, "Davi");
    await userEvent.click(await screen.findByRole("option", { name: "Davi Rocha" }));
    await userEvent.click(await dialog.findByRole("button", { name: "Remove Davi Rocha" }));
    expect(dialog.queryByRole("button", { name: "Remove Davi Rocha" })).not.toBeInTheDocument();
    expect(search).toHaveFocus();
});

it("shows only the verb in the buttons of a row, and names the row for screen readers", () => {
    renderWithIntl(app());
    for (const [name, verb] of [
        ["Edit Council", "Edit"],
        ["Delete Council", "Delete"],
        ["Withdraw Mia", "Withdraw"],
        ["Edit Bulletin", "Edit"],
        ["Approve Bulletin", "Approve"],
        ["Read again Bulletin", "Read again"],
        ["Delete Bulletin", "Delete"],
    ]) {
        const button = screen.getByRole("button", { name });
        const shown = [...button.childNodes].filter((node) => !(node instanceof HTMLElement && node.classList.contains("sr-only")));
        expect(
            shown
                .map((node) => node.textContent)
                .join("")
                .trim(),
        ).toBe(verb);
    }
});

it("keeps the pages of the categories and of the history, and the order of the sources, in the address", async () => {
    address.query = "sort=title%3Aasc&page=2";
    const second = (id: string) => ({ data: [{ ...category, id }], pagination: { page: 2, pageSize: 10, total: 30 } });
    const { rerender } = renderWithIntl(app({}, { categoryPage: second("c9") }));
    const link = (name: string, list: string) => within(screen.getByRole("navigation", { name: list })).getByRole("link", { name });
    const to = (element: HTMLElement) => decodeURIComponent(element.getAttribute("href")!);
    expect(to(screen.getByRole("link", { name: "Show awaiting approval" }))).toBe("/central/knowledge?sort=title:asc&approval=pending");
    expect(to(link("Next", "Categories"))).toBe("/central/knowledge?sort=title:asc&page=2&categoriesPage=3#knowledge-categories");
    const show = screen.getByRole("link", { name: "Show change history" });
    expect(to(show)).toBe("/central/knowledge?sort=title:asc&page=2&historyPage=1");
    expect(writes).toEqual([]);

    show.focus();
    address.query = "historyPage=2";
    const entry = { id: "h1", action: "knowledgeSource.create", user: null, createdAt: updatedAt };
    rerender(app({}, { history: { data: [entry], pagination: { page: 2, pageSize: 10, total: 30 } } }));
    expect(screen.getByText("Source created")).toBeVisible();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Change history" })).toHaveFocus());
    // Without the parameter the history closes: its first page keeps it
    expect(to(link("Previous", "Change history"))).toBe("/central/knowledge?historyPage=1#knowledge-history");
    await userEvent.click(screen.getByRole("button", { name: "Refresh history" }));
    expect(refresh).toHaveBeenCalledOnce();
});

it("shows an editor only the sources, with what they may do to each", () => {
    renderWithIntl(editorApp({}, { modes: { c1: "approval" } }));
    expect(screen.getAllByRole("heading", { level: 3 }).map((title) => title.textContent)).toEqual(["Sources"]);
    expect(screen.getByRole("button", { name: "Edit Bulletin" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Approve Bulletin" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete Bulletin" })).not.toBeInTheDocument();
});

describe("the readers of a source, for an editor", () => {
    const readers = "Who can read this source?";
    const person = { id: "p1", name: "Rosa Lima" };
    const full = {
        ...source,
        visibility: "persons",
        targets: [person.id],
        targetNames: [person],
        text: "At 7 pm",
        question: null,
        url: null,
    };
    const offered = async () => {
        await userEvent.click(await within(await screen.findByRole("dialog")).findByRole("combobox", { name: readers }));
        return (await screen.findAllByRole("option")).map((option) => option.textContent);
    };

    it.each([
        [false, ["Whole Church", "Ministry leaders", "Church administrators", "Selected Ministries"]],
        [true, ["Whole Church", "Ministry leaders", "Church administrators", "Selected Ministries", "Specific people"]],
    ])("offers specific people only to who may list them (%s)", async (choosesPeople, options) => {
        renderWithIntl(editorApp({}, { choosesPeople }));
        await userEvent.click(screen.getByRole("button", { name: "New source" }));
        expect(await offered()).toEqual(options);
    });

    it("shows those of a source for specific people without a way to change them, and saves the rest without them", async () => {
        const sent: unknown[] = [];
        vi.stubGlobal("fetch", async (_url: string, init: RequestInit = {}) => {
            if (init.method) sent.push(JSON.parse(init.body as string));
            return Response.json(full);
        });
        renderWithIntl(editorApp({ visibility: "persons" }));
        await userEvent.click(screen.getByRole("button", { name: "Edit Bulletin" }));
        const dialog = within(await screen.findByRole("dialog"));
        const group = await dialog.findByRole("group", { name: readers });
        expect(group).toHaveTextContent("Specific people");
        expect(within(group).getByRole("listitem")).toHaveTextContent("Rosa Lima");
        expect(within(group).queryByRole("button")).not.toBeInTheDocument();
        expect(dialog.queryByRole("combobox", { name: readers })).not.toBeInTheDocument();

        await userEvent.type(dialog.getByLabelText("Source title"), " II");
        await userEvent.click(dialog.getByRole("button", { name: "Save source" }));
        await waitFor(() => expect(sent).toEqual([{ title: "Bulletin II" }]));
    });
});

it("loads the current version of a category that someone else changed, after asking", async () => {
    const user = userEvent.setup();
    const newer = "2028-01-01T10:05:00.000Z";
    const versions: (string | null)[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit = {}) => {
        versions.push(new Headers(init.headers).get("If-Match"));
        return Response.json({ error: { code: "STALE_RESOURCE" } }, { status: 412 });
    });
    const at = (title: string, updatedAt: string) => (
        <AdministratorKnowledge
            {...({
                churchId: "church",
                categories: [{ id: "c1", title, updatedAt }],
                categoryPage: page([{ id: "c1", title, updatedAt }]),
                sources: page([]),
                delegates: [],
                usage,
                sort: "updatedAt:desc",
                ministries: [],
            } as unknown as ComponentProps<typeof AdministratorKnowledge>)}
        />
    );
    const { rerender } = renderWithIntl(at("Council", updatedAt));
    refresh.mockImplementation(() => rerender(at("Board", newer)));
    await user.click(screen.getByRole("button", { name: "Edit Council" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByLabelText("Category"), " II");
    await user.click(dialog.getByRole("button", { name: "Save category" }));
    await user.click(await dialog.findByRole("button", { name: "Load the current version" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(dialog.getByLabelText("Category")).toHaveValue("Board"));
    await user.type(dialog.getByLabelText("Category"), " II");
    await user.click(dialog.getByRole("button", { name: "Save category" }));
    await waitFor(() => expect(versions).toEqual([updatedAt, newer].map((version) => `"${Date.parse(version)}"`)));
});
