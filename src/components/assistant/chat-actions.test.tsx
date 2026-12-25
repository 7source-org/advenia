import { useRef } from "react";
import { act, createEvent, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "@/features/assistant/schemas";
import { PrivateReads } from "@/hooks/use-private-read";
import { renderWithIntl } from "@test/helpers/render";
import { AssistantWorkspace } from "./assistant-workspace";
import type { ChatMessage, Confirmation, Conversation } from "./chat-api";
import { useAssistantChat } from "./use-assistant-chat";

vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const at = "2028-12-09T10:00:00.000Z";
const later = "2028-12-09T10:05:00.000Z";
const sabbath = "0b8f0f5e-8f0e-4a53-9c56-0d7f3a1f4b11";
const youth = "5c1d2f7a-3b64-4a0e-8a52-6f0f5a9f7c22";
const base = { createdAt: at, updatedAt: at };
const conversation = (id: string, title: string): Conversation => ({ id, title, pinned: false, ...base });
const message = (id: string, more: Partial<ChatMessage> = {}): ChatMessage => ({
    id,
    role: "assistant",
    content: "",
    blocks: [],
    status: "complete",
    rating: null,
    restricted: false,
    ...base,
    ...more,
});
const confirmation = (id: string, more: Partial<Confirmation> = {}): Confirmation => ({
    id,
    conversationId: sabbath,
    operation: "remove_person",
    mode: "conversation",
    status: "pending",
    title: "Remove Mia",
    lines: [],
    secrets: [],
    reason: null,
    replacedById: null,
    outcome: null,
    expiresAt: "2999-01-01T00:00:00.000Z",
    ...base,
    ...more,
});
const task = (status: Task["status"], more: Partial<Task> = {}) =>
    ({
        id: "t1",
        title: "Fill January",
        request: "Fill January",
        status,
        conversationId: sabbath,
        count: 1,
        allowance: 20,
        busy: false,
        steps: [],
        updatedAt: at,
        ...more,
    }) as unknown as Task;

let conversations: Conversation[] = [];
let messages: ChatMessage[] = [];
let confirmations: Confirmation[] = [];
let tasks: Task[] = [];
/** What was changed on the server: method, address and body, in order */
let writes: { method: string; path: string; body: unknown }[] = [];
/** Refuses the next writes with this code */
let refusal: string | null = null;
/** What a write to a confirmation does to the server before it is refused */
let changed: (() => void) | null = null;
/** Holds the answer of the writes until it is called */
let answer: () => Promise<void>;
let held: Promise<void>;
/** From now on a write waits for `answer()`. */
const hold = () => {
    held = new Promise((resolve) => (answer = () => act(async () => resolve())));
};

const page = (data: unknown[]) => Response.json({ data, pagination: { page: 1, pageSize: 50, total: data.length } });
const replace = <T extends { id: string }>(list: T[], id: string, change: Partial<T>) =>
    list.map((row) => (row.id === id ? { ...row, ...change, updatedAt: later } : row));

async function server(url: string, init: RequestInit = {}) {
    const { pathname, searchParams } = new URL(url, "http://localhost");
    const path = pathname.replace("/api/v1/me/assistant/link", "");
    const [, resource, id, , messageId, verb] = path.split("/");
    if (!init.method) {
        if (path === "/conversations") return page(conversations);
        if (path === "/confirmations") return page(confirmations);
        if (path === "/tasks") return page(searchParams.get("active") === "true" ? [] : tasks);
        if (path.endsWith("/messages")) return page(id === sabbath ? messages.toReversed() : []);
        return Response.json({ blockedUntil: null });
    }
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    writes.push({ method: init.method, path, body });
    await held;
    changed?.();
    if (refusal) return Response.json({ error: { code: refusal } }, { status: 409 });
    if (verb === "retry") return new Response(new ReadableStream(), { headers: { "Content-Type": "text/event-stream" } });
    if (messageId) {
        messages = replace(messages, messageId, body);
        return Response.json(messages.find((row) => row.id === messageId));
    }
    if (resource === "conversations") {
        if (init.method === "POST") conversations = [conversation("new", ""), ...conversations];
        else if (init.method === "PATCH") conversations = replace(conversations, id!, body);
        else {
            conversations = conversations.filter((row) => row.id !== id);
            return new Response(null, { status: 204 });
        }
        return Response.json(init.method === "POST" ? conversations[0] : conversations.find((row) => row.id === id));
    }
    if (resource === "confirmations") {
        confirmations = replace(confirmations, id!, { status: path.endsWith("/reject") ? "rejected" : "executed" });
        return Response.json(confirmations.find((row) => row.id === id));
    }
    const status = { pause: "paused", resume: "running", cancel: "cancelled", correct: "review", undo: "complete" } as const;
    tasks = replace(tasks, id!, { status: status[body.action as keyof typeof status] });
    return Response.json(tasks[0]);
}

function LinkChat({ onEscape }: { onEscape: () => void }) {
    const composerRef = useRef<HTMLTextAreaElement | null>(null);
    const caps = { maxCharacters: 4000, maxAudioSeconds: 90 } as never;
    const chat = useAssistantChat({ linkId: "link", name: "Daniel", support: "", voice: false, caps, blockedUntil: null });
    return <AssistantWorkspace chat={chat} name="Daniel" churchName="Central" composerRef={composerRef} onEscape={onEscape} />;
}
const onEscape = vi.fn();
async function open() {
    renderWithIntl(
        <PrivateReads userId="ana">
            <LinkChat onEscape={onEscape} />
        </PrivateReads>,
    );
    await screen.findByRole("log", { name: "Messages in Sabbath" });
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const composer = () => screen.getByRole("textbox", { name: "Message to Daniel" });
const press = (name: string | RegExp) => userEvent.click(button(name));
const openList = () => press("Conversations");
const openTasks = () => userEvent.click(screen.getByRole("tab", { name: /^Tasks/ }));
const expectFocus = (element: () => HTMLElement) => waitFor(() => expect(element()).toHaveFocus());

beforeEach(() => {
    vi.clearAllMocks();
    conversations = [conversation(sabbath, "Sabbath"), conversation(youth, "Youth")];
    messages = [message("hello", { content: "Good morning." })];
    confirmations = [];
    tasks = [];
    writes = [];
    refusal = null;
    changed = null;
    held = Promise.resolve();
    window.history.replaceState(null, "", "/");
    vi.stubGlobal("fetch", vi.fn(server));
});
afterEach(() => vi.unstubAllGlobals());

describe("a confirmation", () => {
    const card = () => screen.getByRole("region", { name: "Remove Mia" });
    const inChat = async (...list: Confirmation[]) => {
        confirmations = list;
        messages = [message("asks", { blocks: list.map(({ id, title }) => ({ type: "confirmation", id, title })) })];
        await open();
        await screen.findByText("Awaiting you");
    };

    it.each(["log", "tasks"])("that changed closes its secure form and shows why (%s)", async (place) => {
        await inChat(confirmation("c1", { mode: "authenticated", secrets: ["confirmation"] }));
        if (place === "tasks") await openTasks();
        await press("Confirm in Advenia");
        const form = await screen.findByRole("dialog", { name: "Confirm in Advenia" });
        await userEvent.type(within(form).getByRole("textbox", { name: "Type the name to confirm" }), "Mia");
        refusal = "AI_CONFIRMATION_INVALIDATED";
        changed = () => (confirmations = replace(confirmations, "c1", { status: "invalidated", reason: "stale" }));
        await userEvent.click(within(form).getByRole("button", { name: "Confirm" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
        expect(within(card()).getByRole("alert")).toHaveTextContent(/^What this would change has changed/);
        await expectFocus(card);
        expect(card()).toHaveAccessibleDescription(/^What this would change has changed/);
    });

    it("gives the focus back to its button when its secure form is cancelled", async () => {
        await inChat(confirmation("c1", { mode: "authenticated", secrets: ["confirmation"] }));
        await press("Confirm in Advenia");
        await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
        await waitFor(() => expect(button("Confirm in Advenia")).toHaveFocus());
    });

    it("asks for the export password twice, with the wizard's rules, and sends it once", async () => {
        await inChat(confirmation("c1", { mode: "authenticated", operation: "export_church", secrets: ["password"] }));
        await press("Confirm in Advenia");
        const form = within(await screen.findByRole("dialog"));
        const password = form.getByLabelText("Export password");
        const again = form.getByLabelText("Repeat the password");
        await userEvent.click(form.getByRole("checkbox"));

        await userEvent.type(password, "short");
        await userEvent.click(form.getByRole("button", { name: "Confirm" }));
        expect(password).toBeInvalid();
        await expectFocus(() => password);
        expect(form.getByText(/at least 12 characters$/i)).toBeVisible();

        await userEvent.clear(password);
        await userEvent.type(password, "correct horse battery");
        await userEvent.type(again, "correct horse batery");
        await userEvent.click(form.getByRole("button", { name: "Confirm" }));
        expect(again).toBeInvalid();
        expect(again).toHaveAccessibleDescription("Passwords do not match");
        await expectFocus(() => again);
        expect(writes).toEqual([]);

        await userEvent.clear(again);
        await userEvent.type(again, "correct horse battery");
        expect(again).toBeValid();
        await userEvent.click(form.getByRole("button", { name: "Confirm" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
        expect(writes.map(({ body }) => body)).toEqual([{ secrets: { password: "correct horse battery" }, acknowledged: true }]);
        await expectFocus(card);
    });

    it.each(["Approve", "Reject"])("%s runs once and leaves the focus on its card", async (name) => {
        await inChat(confirmation("c1"));
        hold();
        await userEvent.dblClick(button(name));
        await expectFocus(() => button("Please wait…"));
        await answer();
        await expectFocus(card);
        expect(writes).toHaveLength(1);
        await userEvent.keyboard("{Escape}");
        expect(onEscape).toHaveBeenCalledOnce();
    });

    it("stays on the button when the approval failed", async () => {
        await inChat(confirmation("c1"));
        refusal = "INTERNAL";
        await press("Approve");
        await waitFor(() => expect(toast.error).toHaveBeenCalled());
        await expectFocus(() => button("Approve"));
    });

    it("rejected in Tasks, where its card goes away, leaves the focus on the title of the list", async () => {
        await inChat(confirmation("c1"));
        await openTasks();
        await press("Reject");
        await waitFor(() => expect(screen.getByRole("heading", { name: "Tasks and confirmations" })).toHaveFocus());
    });
});

describe("a conversation of the list", () => {
    const title = () => screen.getByRole("textbox", { name: "Conversation title" });

    it.each([
        ["saving", () => press("Save"), "Rename Retreat"],
        ["cancelling", () => press("Cancel"), "Rename Youth"],
        ["Esc", () => userEvent.keyboard("{Escape}"), "Rename Youth"],
    ])("keeps the focus on Rename after %s, and Esc then closes the list", async (_, end, name) => {
        await open();
        await openList();
        await press("Rename Youth");
        await userEvent.clear(title());
        await userEvent.type(title(), "Retreat");
        await end();
        await expectFocus(() => button(name));
        await userEvent.keyboard("{Escape}");
        await expectFocus(() => button("Conversations"));
        expect(screen.getByRole("log")).toBeVisible();
        expect(onEscape).not.toHaveBeenCalled();
    });

    it("keeps the new name in its field when it was not saved", async () => {
        await open();
        await openList();
        await press("Rename Youth");
        await userEvent.clear(title());
        refusal = "INTERNAL";
        await userEvent.type(title(), "Retreat{Enter}");
        await waitFor(() => expect(toast.error).toHaveBeenCalled());
        expect(title()).toHaveValue("Retreat");
    });

    it("is pinned once by two quick clicks, and is not read as pressed", async () => {
        await open();
        await openList();
        hold();
        await userEvent.dblClick(button("Pin Youth"));
        await answer();
        expect(await screen.findByRole("button", { name: "Unpin Youth" })).not.toHaveAttribute("aria-pressed");
        expect(button("Unpin Youth")).toHaveFocus();
        expect(writes).toHaveLength(1);
        await press("Unpin Youth");
        await expectFocus(() => button("Pin Youth"));
    });

    it("gives the focus back to Delete after Cancel, and to the list's title when it is gone", async () => {
        await open();
        await openList();
        await press("Delete Youth");
        await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
        await expectFocus(() => button("Delete Youth"));
        await press("Delete Youth");
        await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete conversation" }));
        await waitFor(() => expect(screen.queryByRole("button", { name: "Delete Youth" })).not.toBeInTheDocument());
        await expectFocus(() => screen.getByText("Conversations", { selector: "p" }));
        await userEvent.keyboard("{Escape}");
        await expectFocus(() => button("Conversations"));
    });

    it("with tasks is deleted once, and the focus goes to the composer, or back to Delete after Back", async () => {
        tasks = [task("paused")];
        await open();
        await screen.findByRole("tab", { name: "Tasks (1)" });
        await openList();
        await press("Delete Sabbath");
        const question = () => within(screen.getByRole("alertdialog"));
        await userEvent.click(question().getByRole("button", { name: "Back" }));
        await expectFocus(() => button("Delete Sabbath"));
        await press("Delete Sabbath");
        hold();
        await userEvent.dblClick(question().getByRole("button", { name: "Keep tasks" }));
        await answer();
        await expectFocus(composer);
        expect(writes).toHaveLength(1);
    });
});

describe("New conversation", () => {
    it("creates one with two quick clicks", async () => {
        await open();
        await openList();
        hold();
        await userEvent.dblClick(button("New conversation"));
        await answer();
        await expectFocus(composer);
        expect(writes).toHaveLength(1);
    });

    it("tells that it failed and stays in the list", async () => {
        await open();
        await openList();
        refusal = "INTERNAL";
        await press("New conversation");
        await waitFor(() => expect(toast.error).toHaveBeenCalled());
        await expectFocus(() => button("New conversation"));
        expect(button("Delete Sabbath")).toBeVisible();
    });
});

describe("a reply", () => {
    it("is rated once by two quick clicks", async () => {
        await open();
        await screen.findByText("Good morning.");
        hold();
        await userEvent.dblClick(button("Helpful reply"));
        await answer();
        await waitFor(() => expect(button("Helpful reply")).toHaveAttribute("aria-pressed", "true"));
        expect(button("Helpful reply")).toHaveFocus();
        expect(writes).toHaveLength(1);
    });

    it("tried again leaves the focus on the composer", async () => {
        messages = [message("half", { content: "Half", status: "interrupted" })];
        await open();
        await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
        await expectFocus(composer);
        expect(writes).toHaveLength(1);
    });
});

describe("a task", () => {
    const start = async (...args: Parameters<typeof task>) => {
        tasks = [task(...args)];
        await open();
        await openTasks();
        await screen.findByRole("article");
    };

    it("paused and resumed keeps the focus on the same button", async () => {
        await start("running");
        hold();
        await userEvent.dblClick(button("Pause"));
        await expectFocus(() => button("Please wait…"));
        await answer();
        await expectFocus(() => button("Resume"));
        expect(writes).toHaveLength(1);
    });

    it("cancelled leaves the focus on what became of it", async () => {
        await start("paused");
        await press("Cancel task");
        await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel task" }));
        await waitFor(() => expect(screen.getByText("Cancelled. Completed changes remain.")).toHaveFocus());
    });

    it("corrected leaves the focus on what comes next", async () => {
        await start("paused");
        await userEvent.type(screen.getByRole("textbox", { name: "Describe the revised request" }), "Only the choir");
        await press("Correct task");
        await waitFor(() => expect(screen.getByText("Review the revised plan before resuming")).toHaveFocus());
    });
});

describe("Enter in the composer", () => {
    it("does not send while an input method is composing, nor does Esc close the chat, and says what it does", async () => {
        await open();
        expect(composer()).toHaveAttribute("enterkeyhint", "send");
        await userEvent.type(composer(), "せいか");
        for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
            const enter = createEvent.keyDown(composer(), { key: "Enter", ...composing });
            fireEvent(composer(), enter);
            expect(enter.defaultPrevented).toBe(false);
            fireEvent.keyDown(composer(), { key: "Escape", ...composing });
        }
        expect(composer()).toHaveValue("せいか");
        expect(onEscape).not.toHaveBeenCalled();
        fireEvent.keyDown(composer(), { key: "Enter" });
        expect(composer()).toHaveValue("");
        await waitFor(() => expect(writes).toHaveLength(1));
    });
});
