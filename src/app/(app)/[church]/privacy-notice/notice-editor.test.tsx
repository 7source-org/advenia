import { createEvent, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
// Loaded on demand: compiled before the tests, so they don't wait for it
import "@/components/rich-text-editor";
import type { NoticeTexts } from "@/features/privacy/schemas";
import { publishNoticeAction, saveNoticeDraftAction } from "./actions";
import { NoticeEditor } from "./notice-editor";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh }),
}));
vi.mock("./actions", () => ({ publishNoticeAction: vi.fn(), pullNoticeReadyTextAction: vi.fn(), saveNoticeDraftAction: vi.fn() }));

const save = vi.mocked(saveNoticeDraftAction);
const [V1, V2, V3] = ["2028-01-01T10:00:00.000Z", "2028-01-01T10:05:00.000Z", "2028-01-01T10:10:00.000Z"];
const english = '<h2>Our data</h2><p>Ask <a href="https://example.org">us</a>.</p>';

const notice = (texts: NoticeTexts, version: string) => (
    <NoticeEditor
        churchId="c1"
        defaultLanguage="en"
        texts={texts}
        version={version}
        nextVersion={2}
        hasContact
        newerReadyTextAvailable={false}
        settingsHref="/central/settings"
    />
);

type User = ReturnType<typeof userEvent.setup>;
const editor = () => screen.findByRole("textbox", { name: /^Draft/ });
const press = (user: User, name: string) => user.click(screen.getByRole("button", { name }));
const inLanguage = (user: User, name: RegExp) => user.click(screen.getByRole("tab", { name }));
const closingTheTab = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

/** Adds a paragraph the way a paste does: jsdom has no typing in a rich text. */
async function write(text: string) {
    const target = await editor();
    const paste = createEvent.paste(target, { clipboardData: { getData: () => text, types: ["text/plain"] } });
    fireEvent(target, paste);
    await waitFor(() => expect(target).toHaveTextContent(text));
}

/** What a save sent: its texts and the version it was over. */
const sent = () => {
    const [, { texts }, version] = save.mock.lastCall!;
    return { texts, version };
};

beforeEach(() => {
    // jsdom has no layout, which the editor asks for to bring the caret into view
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () => new DOMRect();
    vi.resetAllMocks();
    save.mockResolvedValue({ ok: false, code: "STALE_RESOURCE", error: "Changed by someone else" });
});

it("shows the text to read while the editor arrives", async () => {
    renderWithIntl(notice({ en: english }, V1));
    expect(screen.queryByRole("textbox", { name: /^Draft/ })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Our data" })).toBeInTheDocument();
    expect(await editor()).toHaveTextContent("Our data");
    expect(screen.getAllByRole("heading", { name: "Our data" })).toHaveLength(1);
});

it("keeps the text when someone else saved first, and loads their version only after asking", async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(notice({ en: english }, V1));
    refresh.mockImplementation(() => rerender(notice({ en: "<p>Their text</p>" }, V2)));
    await write("We meet every Sabbath.");
    await press(user, "Save draft");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("What you wrote is still here");
    expect(await editor()).toHaveTextContent("We meet every Sabbath.");

    await press(user, "Load the current version");
    await user.click(await screen.findByRole("button", { name: "Keep editing" }));
    expect(await editor()).toHaveTextContent("We meet every Sabbath.");
    await press(user, "Load the current version");
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(async () => expect(await editor()).toHaveTextContent(/^Their text$/));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await waitFor(async () => expect(await editor()).toHaveFocus());

    await write("We meet every Sabbath.");
    await press(user, "Save draft");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(sent().version).toBe(V2);
});

it("keeps the languages being written when the page is read again, and updates the others", async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(notice({ en: english, "pt-BR": "<p>Nosso aviso</p>" }, V1));
    await write("We meet every Sabbath.");

    // Someone else changed only the translation: the save goes over their version
    rerender(notice({ en: english, "pt-BR": "<p>Aviso novo</p>" }, V2));
    expect(await editor()).toHaveTextContent("We meet every Sabbath.");
    await inLanguage(user, /Português/);
    await waitFor(async () => expect(await editor()).toHaveTextContent("Aviso novo"));
    await press(user, "Save draft");
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(sent()).toEqual({ texts: { en: expect.stringContaining("We meet every Sabbath.") }, version: V2 });

    // Then the text being written too: saving is refused, whatever the page has read since
    rerender(notice({ en: "<p>Their text</p>", "pt-BR": "<p>Aviso novo</p>" }, V3));
    await press(user, "Save draft");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(sent().version).toBe(V2);
});

it("shows an untouched text as someone else left it when the page is read again", async () => {
    const { rerender } = renderWithIntl(notice({ en: english }, V1));
    expect(await editor()).toHaveTextContent("Our data");
    rerender(notice({ en: "<p>Their text</p>" }, V2));
    await waitFor(async () => expect(await editor()).toHaveTextContent(/^Their text$/));
    expect(closingTheTab()).toBe(false);
});

it("asks before the tab closes while any language is unsaved, and not when its text is back as it was", async () => {
    const user = userEvent.setup();
    renderWithIntl(notice({ en: english }, V1));
    await editor();
    expect(closingTheTab()).toBe(false);
    await write("We meet every Sabbath.");
    expect(closingTheTab()).toBe(true);
    // The editor writes a link with more attributes than the one kept: still the same text
    fireEvent.keyDown(await editor(), { key: "z", code: "KeyZ", ctrlKey: true });
    await waitFor(async () => expect(await editor()).not.toHaveTextContent("We meet every Sabbath."));
    expect(closingTheTab()).toBe(false);

    await write("We meet every Sabbath.");
    await inLanguage(user, /Español/);
    expect(closingTheTab()).toBe(true);
});

it("shows a refusal of the save under the text when it came from publishing", async () => {
    const user = userEvent.setup();
    renderWithIntl(notice({ en: english }, V1));
    await write("We meet every Sabbath.");
    await press(user, "Publish version 2");
    const dialog = await screen.findByRole("dialog", { name: "Publish version 2?" });
    await user.type(within(dialog).getByLabelText("What changed"), "The hours");
    await user.click(within(dialog).getByRole("button", { name: "Publish version 2" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Copy my text" })).toBeInTheDocument();
    expect(publishNoticeAction).not.toHaveBeenCalled();
});

describe("Copy my text", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        toast.dismiss();
    });

    async function refused(copy?: (items: { items: Record<string, Blob> }[]) => Promise<void>) {
        const user = userEvent.setup();
        vi.stubGlobal(
            "ClipboardItem",
            class {
                constructor(readonly items: Record<string, Blob>) {}
            },
        );
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: copy && { write: copy } });
        renderWithIntl(
            <>
                {notice({ en: english }, V1)}
                <Toaster />
            </>,
        );
        await inLanguage(user, /Português/);
        await write("Nos reunimos no sábado.");
        await press(user, "Save draft");
        await user.click(await screen.findByRole("button", { name: "Copy my text" }));
        return user;
    }

    it("copies the language being edited, with and without its formatting", async () => {
        const copy = vi.fn(async (_: { items: Record<string, Blob> }[]) => {});
        await refused(copy);
        expect(await screen.findByText("Text copied")).toBeInTheDocument();
        const { items } = copy.mock.calls[0]![0][0]!;
        expect(await items["text/plain"]!.text()).toBe("Nos reunimos no sábado.");
        expect(await items["text/html"]!.text()).toBe("<p>Nos reunimos no sábado.</p>");
    });

    it("selects the text when the browser cannot copy", async () => {
        await refused();
        expect(await screen.findByText(/It is selected/)).toBeInTheDocument();
        await waitFor(async () => expect(await editor()).toHaveFocus());
        expect(document.getSelection()?.toString()).toContain("Nos reunimos no sábado.");
    });
});

describe("Language semantics and publish reasons (PE-19, PE-21, PE-22)", () => {
    it("gives each language tab a panel, names the editor with the language and marks the text with its lang", async () => {
        const user = userEvent.setup();
        renderWithIntl(notice({ en: english, "pt-BR": "<p>Nosso aviso</p>" }, V1));

        const enTab = screen.getByRole("tab", { name: /English/ });
        const enPanel = screen.getByRole("tabpanel");
        expect(enTab).toHaveAttribute("aria-controls", enPanel.id);
        expect(enTab).not.toHaveAttribute("lang");
        expect(within(enTab).getByText("English")).toHaveAttribute("lang", "en");

        const enEditor = await screen.findByRole("textbox", { name: "Draft (English)" });
        expect(enEditor).toHaveAttribute("lang", "en");
        expect(enPanel).toContainElement(enEditor);

        const ptTab = screen.getByRole("tab", { name: "Português (Brasil)" });
        expect(ptTab).not.toHaveAttribute("lang");
        expect(within(ptTab).getByText("Português (Brasil)")).toHaveAttribute("lang", "pt-BR");
        await user.click(ptTab);

        const ptPanel = screen.getByRole("tabpanel");
        expect(ptTab).toHaveAttribute("aria-controls", ptPanel.id);
        const ptEditor = await screen.findByRole("textbox", { name: "Draft (Português (Brasil))" });
        expect(ptEditor).toHaveAttribute("lang", "pt-BR");
        expect(ptPanel).toContainElement(ptEditor);
    });

    it("keeps Publish enabled when the default language is empty and explains why beside the field", async () => {
        const user = userEvent.setup();
        renderWithIntl(notice({ "pt-BR": "<p>Nosso aviso</p>" }, V1));

        await inLanguage(user, /Português/);
        const publishButton = screen.getByRole("button", { name: "Publish version 2" });
        expect(publishButton).toBeEnabled();

        await user.click(publishButton);
        expect(screen.queryByRole("dialog", { name: "Publish version 2?" })).not.toBeInTheDocument();
        expect(screen.getByRole("alert")).toHaveTextContent("Write the notice in English before publishing.");
        expect(screen.getByRole("tab", { name: /English/ })).toHaveAttribute("aria-selected", "true");
    });

    it("keeps Publish enabled without a summary and shows the reason beside the summary field", async () => {
        const user = userEvent.setup();
        renderWithIntl(notice({ en: english }, V1));

        await press(user, "Publish version 2");
        const dialog = await screen.findByRole("dialog", { name: "Publish version 2?" });
        const publishConfirm = within(dialog).getByRole("button", { name: "Publish version 2" });
        expect(publishConfirm).toBeEnabled();

        await user.click(publishConfirm);
        expect(publishNoticeAction).not.toHaveBeenCalled();
        const summary = within(dialog).getByLabelText("What changed");
        expect(summary).toHaveAttribute("aria-invalid", "true");
        expect(summary).toHaveFocus();
        expect(within(dialog).getByRole("alert")).toHaveTextContent("Say what changed before publishing.");
    });
});
