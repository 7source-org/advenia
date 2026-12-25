import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { EditorKnowledge } from "./editor-knowledge";
import type { KnowledgeSourceSummary } from "./knowledge-api";
// Loaded on demand: here beforehand, so that no test waits for it to compile
import "./knowledge-source-form";

vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
    usePathname: () => "/central/knowledge",
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/(app)/[church]/knowledge/actions", () => ({ searchKnowledgePeopleAction: vi.fn() }));

const OPENED = "2028-01-01T10:00:00.000Z";
const NEWER = "2028-01-01T10:05:00.000Z";
const category = { id: "c1", title: "Council", updatedAt: OPENED };
const ARTICLE = "The council meets on the first Sunday.";
const summary: KnowledgeSourceSummary = {
    id: "s1",
    title: "Bulletin",
    categoryId: "c1",
    visibility: "church",
    published: false,
    priority: 0,
    startsAt: null,
    endsAt: null,
    status: "ready",
    approval: "approved",
    url: null,
    refreshMinutes: null,
    checkedAt: null,
    fetchedAt: null,
    fetchError: null,
    revision: 1,
    file: false,
    updatedAt: OPENED,
};
const article = { ...summary, text: ARTICLE, question: "When is the council?", targets: [], targetNames: [] };
const document = { ...article, text: null, question: null, file: true };
const webPage = { ...article, text: "Snapshot", question: null, url: "https://example.org/", refreshMinutes: 1440 };

type Sent = { url: string; method: string; ifMatch: string | null; body: Record<string, unknown> };
const saves: Sent[] = [];
/** What the API answers to each read of the source, in order; the last one repeats */
let reads: (() => Response | Promise<Response>)[];
const answers = (body: unknown, status = 200) => Response.json(body, { status });

const uploads: { finish: () => void }[] = [];
/** An upload that finishes when the test says so */
class PendingXhr {
    status = 201;
    response = { id: "up-1", fileName: "minutes.pdf", contentType: "application/pdf", size: 5 };
    upload = { onprogress: null };
    onload: (() => void) | null = null;
    open() {}
    setRequestHeader() {}
    send() {
        uploads.push({ finish: () => this.onload?.() });
    }
}

beforeEach(() => {
    saves.length = 0;
    uploads.length = 0;
    reads = [() => answers(article)];
    vi.stubGlobal("XMLHttpRequest", PendingXhr);
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
        if (!init.method) return (reads.length > 1 ? reads.shift()! : reads[0]!)();
        saves.push({
            url,
            method: init.method,
            ifMatch: new Headers(init.headers).get("If-Match"),
            body: JSON.parse(String(init.body)),
        });
        return answers({ error: { code: "STALE_RESOURCE" } }, 412);
    });
});
afterEach(() => vi.unstubAllGlobals());

const page = <T,>(data: T[]) => ({ data, pagination: { page: 1, pageSize: 10, total: data.length } });
const screenWith = (source: KnowledgeSourceSummary) => (
    <EditorKnowledge
        churchId="church"
        categories={[category]}
        sources={page([source])}
        sort="updatedAt:desc"
        ministries={[]}
        modes={{ c1: "direct" }}
        choosesPeople
    />
);
const dialog = () => within(screen.getByRole("dialog"));
async function open(user: UserEvent, name: string) {
    const view = renderWithIntl(screenWith(summary));
    await user.click(screen.getByRole("button", { name }));
    await screen.findByRole("dialog");
    // The form of a new source arrives with its code
    if (name === "New source") await dialog().findByLabelText("Source title");
    return view;
}

const choose = (user: UserEvent, kind: string) => user.click(dialog().getByRole("radio", { name: kind }));
async function save(user: UserEvent) {
    await user.click(dialog().getByRole("button", { name: "Save source" }));
    await waitFor(() => expect(saves).toHaveLength(1));
    return saves[0]!;
}

describe("the Knowledge source dialog", () => {
    it("shows an error, with no fields and no Save, when the source does not load, and tries again", async () => {
        const user = userEvent.setup();
        reads = [() => Promise.reject(new TypeError("Failed to fetch")), () => answers(article)];
        await open(user, "Edit Bulletin");

        expect(await dialog().findByRole("alert")).toBeVisible();
        expect(dialog().queryAllByRole("textbox")).toEqual([]);
        expect(dialog().queryByRole("button", { name: "Save source" })).not.toBeInTheDocument();
        await user.click(dialog().getByRole("button", { name: "Try again" }));
        expect(await dialog().findByLabelText("Text or answer")).toHaveValue(ARTICLE);
        expect(dialog().queryByRole("alert")).not.toBeInTheDocument();
    });

    it("gives the focus back to its title while it tries again, and says why it failed when that is known", async () => {
        const user = userEvent.setup();
        reads = [() => answers({ error: { code: "NOT_FOUND" } }, 404), () => new Promise(() => {})];
        await open(user, "Edit Bulletin");

        expect(await dialog().findByRole("alert")).toHaveTextContent(
            "This source could not be loaded, so it cannot be edited now. Not found",
        );
        await user.click(dialog().getByRole("button", { name: "Try again" }));
        expect(await dialog().findByRole("status")).toHaveTextContent("Loading…");
        expect(dialog().getByRole("heading", { name: "Edit source" })).toHaveFocus();
    });

    it("brings the article back whole after a try at a web page, and sends only the text", async () => {
        const user = userEvent.setup();
        await open(user, "New source");
        await user.type(dialog().getByLabelText("Source title"), "Bulletin");
        await user.type(dialog().getByLabelText("Question (optional)"), "When?");
        await user.type(dialog().getByLabelText("Text or answer"), ARTICLE);

        await choose(user, "Web page");
        expect(dialog().getByLabelText("Text or answer")).not.toBeVisible();
        await user.type(dialog().getByLabelText("Page address"), "h");
        await choose(user, "Text");
        expect(dialog().getByLabelText("Page address")).not.toBeVisible();
        expect(dialog().getByLabelText("Text or answer")).toHaveValue(ARTICLE);
        expect(dialog().getByLabelText("Question (optional)")).toHaveValue("When?");

        const { method, body } = await save(user);
        expect(method).toBe("POST");
        expect(body).toMatchObject({ title: "Bulletin", text: ARTICLE, question: "When?" });
        expect(body).not.toHaveProperty("url");
        expect(body).not.toHaveProperty("uploadId");
    });

    it("leaves the text alone when an upload finishes after the person went back to it", async () => {
        const user = userEvent.setup();
        await open(user, "New source");
        await user.type(dialog().getByLabelText("Source title"), "Bulletin");
        await choose(user, "File");
        await user.upload(dialog().getByLabelText("Choose file"), new File(["x"], "minutes.pdf"));
        await choose(user, "Text");
        await user.type(dialog().getByLabelText("Question (optional)"), "When?");
        await user.type(dialog().getByLabelText("Text or answer"), ARTICLE);
        await act(async () => uploads[0]!.finish());

        expect(dialog().getByRole("radio", { name: "Text" })).toBeChecked();
        expect(dialog().getByLabelText("Text or answer")).toHaveValue(ARTICLE);
        const { body } = await save(user);
        expect(body).toMatchObject({ text: ARTICLE, question: "When?" });
        expect(body).not.toHaveProperty("uploadId");

        // The file is kept too, under its own kind.
        await choose(user, "File");
        expect(dialog().getByRole("button", { name: "Remove minutes.pdf" })).toBeVisible();
        saves.length = 0;
        const file = (await save(user)).body;
        expect(file).toMatchObject({ uploadId: "up-1", question: null });
        expect(file).not.toHaveProperty("text");
    });

    it.each([
        ["Text", "Text or answer"],
        ["Web page", "Page address"],
    ])("asks for the content of the chosen kind: %s", async (kind, label) => {
        const user = userEvent.setup();
        await open(user, "New source");
        await user.type(dialog().getByLabelText("Source title"), "Bulletin");
        await choose(user, kind);
        await user.click(dialog().getByRole("button", { name: "Save source" }));
        expect(await dialog().findByRole("alert")).toHaveTextContent("This field is required");
        expect(dialog().getByLabelText(label)).toBeInvalid();
        expect(dialog().getByLabelText(label)).toHaveFocus();
        expect(saves).toEqual([]);
    });

    it("asks for a file when the kind is a file, until one is uploaded", async () => {
        const user = userEvent.setup();
        await open(user, "New source");
        await user.type(dialog().getByLabelText("Source title"), "Bulletin");
        await choose(user, "File");
        await user.click(dialog().getByRole("button", { name: "Save source" }));
        expect(await dialog().findByRole("alert")).toHaveTextContent("This field is required");
        await user.upload(dialog().getByLabelText("Choose file"), new File(["x"], "minutes.pdf"));
        await act(async () => uploads[0]!.finish());
        await waitFor(() => expect(dialog().queryByRole("alert")).not.toBeInTheDocument());
        expect((await save(user)).body).toMatchObject({ uploadId: "up-1" });
    });

    it.each([
        ["Text", article],
        ["File", document],
        ["Web page", webPage],
    ])("opens a source on its own kind (%s) and sends its content only when it changed", async (kind, source) => {
        const user = userEvent.setup();
        reads = [() => answers(source)];
        await open(user, "Edit Bulletin");
        expect(await dialog().findByRole("radio", { name: kind })).toBeChecked();
        // Looking at another kind changes nothing.
        await choose(user, kind === "File" ? "Text" : "File");
        await choose(user, kind);
        await user.click(dialog().getByRole("checkbox", { name: "Published" }));
        expect(await save(user)).toEqual({
            url: "/api/v1/churches/church/assistant/knowledge/sources/s1",
            method: "PATCH",
            ifMatch: `"${Date.parse(OPENED)}"`,
            body: { published: true },
        });
    });

    it("replaces a text by a web page, without the question a page cannot have", async () => {
        const user = userEvent.setup();
        await open(user, "Edit Bulletin");
        await dialog().findByLabelText("Text or answer");
        await choose(user, "Web page");
        await user.type(dialog().getByLabelText("Page address"), "https://example.org/");
        expect((await save(user)).body).toEqual({ url: "https://example.org/", refreshMinutes: 1440, question: null });
    });

    it("sends the version of the source it read, even after the page reads a newer one, and reads again at the next opening", async () => {
        const user = userEvent.setup();
        reads = [() => answers(article), () => answers({ ...article, title: "Minutes", updatedAt: NEWER })];
        const { rerender } = await open(user, "Edit Bulletin");
        await user.type(await dialog().findByLabelText("Source title"), " II");
        rerender(screenWith({ ...summary, title: "Minutes", updatedAt: NEWER }));
        expect(await save(user)).toMatchObject({ ifMatch: `"${Date.parse(OPENED)}"`, body: { title: "Bulletin II" } });
        // A refusal keeps what was typed.
        expect(dialog().getByLabelText("Source title")).toHaveValue("Bulletin II");

        await user.keyboard("{Escape}");
        await user.click(await screen.findByRole("button", { name: "Discard" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
        await user.click(screen.getByRole("button", { name: "Edit Minutes" }));
        await screen.findByRole("dialog");
        expect(await dialog().findByLabelText("Source title")).toHaveValue("Minutes");
        await user.type(dialog().getByLabelText("Source title"), " II");
        saves.length = 0;
        expect((await save(user)).ifMatch).toBe(`"${Date.parse(NEWER)}"`);
    });
});
