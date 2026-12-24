import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { ConfirmResult, Refusal } from "@/hooks/use-confirm";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { renderWithIntl } from "@test/helpers/render";
import { FormDialog, FormDialogFooter, useDialogForm } from "./form-dialog";

const label = {
    text: "Text",
    notice: "Notice",
    phoneMenu: "Phone menu",
    note: "Note",
    people: "People",
    write: "Write",
    load: "Load the current version",
    top: "Top",
    filter: "Inactive",
    file: "File",
    account: "Account",
    settings: "Settings",
};

const push = vi.fn();
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ push }) }));

const save = vi.fn<() => Promise<ConfirmResult>>();
const followed = vi.fn();

/** Stands for Next.js's own handler of a link, which navigates unless someone stopped the click. */
function AppLink({ href, onClick, children, ...props }: ComponentProps<"a">) {
    return (
        <a
            {...props}
            href={href}
            onClick={(event) => {
                onClick?.(event);
                event.preventDefault();
                followed(href);
            }}>
            {children}
        </a>
    );
}

function NoteForm() {
    const [note, setNote] = useState("");
    const [saving, setSaving] = useState(false);
    const [failure, setFailure] = useState<Refusal>();
    const { close } = useDialogForm({ dirty: note !== "", saving });
    return (
        <form
            method="post"
            onSubmit={async (event) => {
                event.preventDefault();
                setSaving(true);
                const result = await save();
                setSaving(false);
                if (result.ok) close();
                else setFailure(result);
            }}>
            <DialogTitle>{label.note}</DialogTitle>
            <input aria-label={label.text} value={note} onChange={(event) => setNote(event.target.value)} />
            <AppLink href="/central/people">{label.people}</AppLink>
            <FormDialogFooter submitLabel="Save" failure={failure} />
        </form>
    );
}

async function openNote(typed: string) {
    const user = userEvent.setup();
    renderWithIntl(
        <FormDialog trigger={<Button>{label.write}</Button>}>
            <NoteForm />
        </FormDialog>,
    );
    await user.click(screen.getByRole("button", { name: "Write" }));
    const field = await screen.findByLabelText("Text");
    await user.click(field);
    if (typed) await user.type(field, typed);
    return { user, field };
}

const question = () => screen.queryByRole("alertdialog", { name: "Discard the changes?" });
const closingTheTab = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

beforeEach(() => vi.clearAllMocks());

const ways: Record<string, (user: ReturnType<typeof userEvent.setup>) => Promise<unknown>> = {
    Esc: (user) => user.keyboard("{Escape}"),
    "a tap outside": (user) => user.click(document.querySelector("[data-slot=dialog-overlay]")!),
    X: (user) => user.click(screen.getByRole("button", { name: "Close" })),
    Cancel: (user) => user.click(screen.getByRole("button", { name: "Cancel" })),
};

describe.each(Object.entries(ways))("closing a form dialog with %s", (_, leave) => {
    it("asks when something changed: keeps the text and the focus, or discards", async () => {
        const { user, field } = await openNote("Bring the keys");
        await leave(user);
        expect(await screen.findByRole("alertdialog", { name: "Discard the changes?" })).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Keep editing" }));
        await waitFor(() => expect(question()).not.toBeInTheDocument());
        await waitFor(() => expect(field).toHaveFocus());
        expect(field).toHaveValue("Bring the keys");

        await leave(user);
        await user.click(await screen.findByRole("button", { name: "Discard" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
        await waitFor(() => expect(screen.getByRole("button", { name: "Write" })).toHaveFocus());

        await user.click(screen.getByRole("button", { name: "Write" }));
        expect(await screen.findByLabelText("Text")).toHaveValue("");
    });

    it("does not ask when what was typed is gone again", async () => {
        const { user } = await openNote("a{Backspace}");
        await leave(user);
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
        expect(question()).not.toBeInTheDocument();
    });

    it("does nothing while it saves, and shows a refusal with the text", async () => {
        let answer!: (result: ConfirmResult) => void;
        save.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
        const { user, field } = await openNote("Bring the keys");
        await user.click(screen.getByRole("button", { name: "Save" }));
        expect(screen.getByRole("button", { name: "Saving…" })).toBeInTheDocument();
        await leave(user);
        expect(screen.getByRole("dialog")).toBeInTheDocument();
        expect(question()).not.toBeInTheDocument();

        answer({ ok: false, error: "Refused by the service" });
        expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent("Refused by the service");
        expect(field).toHaveValue("Bring the keys");
    });
});

it("Esc on the question closes only the question", async () => {
    const { user, field } = await openNote("Bring the keys");
    await user.keyboard("{Escape}");
    await screen.findByRole("alertdialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(question()).not.toBeInTheDocument());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(field).toHaveValue("Bring the keys");
    await waitFor(() => expect(field).toHaveFocus());
});

it("asks before the tab closes only while something typed would be lost", async () => {
    const { user, field } = await openNote("");
    expect(closingTheTab()).toBe(false);
    await user.type(field, "a");
    expect(closingTheTab()).toBe(true);
    await user.type(field, "{Backspace}");
    expect(closingTheTab()).toBe(false);

    await user.type(field, "Bring the keys");
    save.mockResolvedValueOnce({ ok: true });
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(closingTheTab()).toBe(false);
});

describe("following a link of the app", () => {
    it("asks inside the dialog, then follows it", async () => {
        const { user, field } = await openNote("Bring the keys");
        await user.click(screen.getByRole("link", { name: "People" }));
        await user.click(await screen.findByRole("button", { name: "Keep editing" }));
        await waitFor(() => expect(field).toHaveFocus());
        expect(followed).not.toHaveBeenCalled();

        await user.click(screen.getByRole("link", { name: "People" }));
        await user.click(await screen.findByRole("button", { name: "Discard" }));
        expect(followed).toHaveBeenCalledExactlyOnceWith("/central/people");
    });

    function Page() {
        const [notice, setNotice] = useState("");
        const [note, setNote] = useState("");
        const forNotice = useUnsavedChanges(notice !== "", { staysOnPage: true });
        const forNote = useUnsavedChanges(note !== "");
        return (
            <>
                <input aria-label={label.notice} value={notice} onChange={(event) => setNotice(event.target.value)} />
                <input aria-label={label.note} value={note} onChange={(event) => setNote(event.target.value)} />
                <button onClick={() => forNotice.ask(() => setNotice(""))}>{label.load}</button>
                {forNotice.question}
                {forNote.question}
                <AppLink href="/central/people">{label.people}</AppLink>
                <AppLink href="#top">{label.top}</AppLink>
                <AppLink href="?people=inactive">{label.filter}</AppLink>
                <AppLink href="/api/v1/me/export">{label.file}</AppLink>
                <DropdownMenu>
                    <DropdownMenuTrigger>{label.account}</DropdownMenuTrigger>
                    <DropdownMenuContent>
                        <DropdownMenuItem render={<AppLink href="/settings">{label.settings}</AppLink>} />
                    </DropdownMenuContent>
                </DropdownMenu>
                <Sheet>
                    <SheetTrigger>{label.phoneMenu}</SheetTrigger>
                    <SheetContent>
                        <SheetTitle>{label.phoneMenu}</SheetTitle>
                        <AppLink href="/settings">{label.settings}</AppLink>
                    </SheetContent>
                </Sheet>
            </>
        );
    }

    it("asks once for all the forms of a page, and not without changes", async () => {
        const user = userEvent.setup();
        renderWithIntl(<Page />);
        await user.click(screen.getByRole("link", { name: "People" }));
        expect(followed).toHaveBeenCalledOnce();

        await user.type(screen.getByLabelText("Notice"), "Privacy");
        await user.type(screen.getByLabelText("Note"), "Keys");
        await user.click(screen.getByRole("link", { name: "People" }));
        expect(await screen.findAllByRole("alertdialog")).toHaveLength(1);
        await user.click(screen.getByRole("button", { name: "Discard" }));
        expect(followed).toHaveBeenCalledTimes(2);
        await waitFor(() => expect(question()).not.toBeInTheDocument());
    });

    it("leaves alone a new tab, a place on the page and a file", async () => {
        const user = userEvent.setup();
        renderWithIntl(<Page />);
        await user.type(screen.getByLabelText("Notice"), "Privacy");
        fireEvent.click(screen.getByRole("link", { name: "People" }), { ctrlKey: true });
        await user.click(screen.getByRole("link", { name: "Top" }));
        await user.click(screen.getByRole("link", { name: "File" }));
        expect(followed).toHaveBeenCalledTimes(3);
        expect(question()).not.toBeInTheDocument();
    });

    it("does not ask for a filter of the page when the form stays on it, and asks for one that does not", async () => {
        const user = userEvent.setup();
        renderWithIntl(<Page />);
        await user.type(screen.getByLabelText("Notice"), "Privacy");
        await user.click(screen.getByRole("link", { name: "Inactive" }));
        expect(followed).toHaveBeenCalledExactlyOnceWith("?people=inactive");
        expect(question()).not.toBeInTheDocument();

        await user.type(screen.getByLabelText("Note"), "Keys");
        await user.click(screen.getByRole("link", { name: "Inactive" }));
        expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
        expect(followed).toHaveBeenCalledOnce();
    });

    it.each([
        ["a menu", "Account", "menuitem"],
        ["the phone's menu", "Phone menu", "link"],
    ])("asks for a link in %s too", async (_, opener, role) => {
        const user = userEvent.setup();
        renderWithIntl(<Page />);
        const notice = screen.getByLabelText("Notice");
        await user.type(notice, "Privacy");
        const pick = async () => {
            await user.click(screen.getByRole("button", { name: opener }));
            await user.click(await screen.findByRole(role, { name: "Settings" }));
            expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
            await waitFor(() => expect(screen.getByRole("button", { name: "Keep editing" })).toHaveFocus());
        };
        await pick();
        await user.click(screen.getByRole("button", { name: "Keep editing" }));
        await waitFor(() => expect(notice).toHaveFocus());
        expect(notice).toHaveValue("Privacy");
        expect(screen.queryByRole(role, { name: "Settings" })).not.toBeInTheDocument();
        expect(followed).not.toHaveBeenCalled();

        await pick();
        await user.click(screen.getByRole("button", { name: "Discard" }));
        await waitFor(() => expect(followed.mock.calls.length + push.mock.calls.length).toBe(1));
    });

    it("asks before anything else that discards, and runs it at once when nothing would be lost", async () => {
        const user = userEvent.setup();
        renderWithIntl(<Page />);
        const load = screen.getByRole("button", { name: "Load the current version" });
        await user.type(screen.getByLabelText("Notice"), "Privacy");
        await user.click(load);
        await user.click(await screen.findByRole("button", { name: "Discard" }));
        expect(screen.getByLabelText("Notice")).toHaveValue("");
        await waitFor(() => expect(question()).not.toBeInTheDocument());
        await user.click(load);
        expect(question()).not.toBeInTheDocument();
    });
});
