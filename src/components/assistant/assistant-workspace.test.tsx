import { Profiler, useRef, useState } from "react";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivateReads } from "@/hooks/use-private-read";
import { renderWithIntl } from "@test/helpers/render";
import en from "../../../messages/en.json";
import { Toaster } from "@/components/ui/sonner";
import { Announcer } from "./announcer";
import { AssistantWorkspace } from "./assistant-workspace";
import type { ChatMessage, StreamEvent } from "./chat-api";
import type { Block, Task } from "@/features/assistant/schemas";
import { useAssistantChat } from "./use-assistant-chat";

/** How many times the content of each message was rendered: every bubble shows its blocks through this one */
let bubbles = 0;
vi.mock("./assistant-blocks", async (original) => {
    const actual = await original<typeof import("./assistant-blocks")>();
    return {
        ...actual,
        AssistantBlocks: (props: Parameters<typeof actual.AssistantBlocks>[0]) => {
            bubbles++;
            return actual.AssistantBlocks(props);
        },
    };
});

const conversationId = "0b8f0f5e-8f0e-4a53-9c56-0d7f3a1f4b11";
const otherId = "5c1d2f7a-3b64-4a0e-8a52-6f0f5a9f7c22";
const at = "2028-12-09T10:00:00.000Z";
const message = (id: string, role: ChatMessage["role"], content: string, status: ChatMessage["status"] = "complete"): ChatMessage => ({
    id,
    role,
    content,
    status,
    blocks: [],
    rating: null,
    restricted: false,
    createdAt: at,
    updatedAt: at,
});

/** A reply the test streams piece by piece, as the server would: what it answers and when it closes are separate. */
type Reply = {
    path: string;
    /** What the Person sent (undefined for a retry) */
    content?: string;
    aborted: () => boolean;
    /** Sends a `start` event that was held (`holdStart`) */
    start: () => Promise<void>;
    say: (text: string) => Promise<void>;
    /** Ends the reply from inside the server, where `act` is already running */
    finish: (status?: ChatMessage["status"], blocks?: Block[]) => void;
    end: (status?: ChatMessage["status"], blocks?: Block[]) => Promise<void>;
    close: () => Promise<void>;
    /** The connection drops: the server keeps the reply as interrupted */
    fail: () => Promise<void>;
    /** Refuses the request after its reply began: the server keeps nothing of it */
    refuse: (code: string) => Promise<void>;
};
let replies: Reply[] = [];
/** The messages the server keeps in each conversation, oldest first */
let kept: Record<string, ChatMessage[]> = {};
/** No request gets an answer */
let offline = false;
/** No page of older messages gets an answer */
let lostPages = false;
/** Holds the `start` event of the next replies, as while the server screens a message */
let holdStart = false;
/** Answers the next message with an error instead of a reply */
let refusal: { status: number; error: { code: string; details?: object } } | null = null;
const conversation = { id: conversationId, title: "Sabbath", pinned: false, createdAt: at, updatedAt: at };
const other = { ...conversation, id: otherId, title: "Youth" };
let conversations: (typeof conversation)[] = [];
/** Settles when the server may answer the creation of a conversation */
let creation: Promise<void> = Promise.resolve();
/** The length in seconds of each recording sent to be transcribed */
let uploads: number[] = [];
/** The tasks of the Link, and what the server was asked to do with them */
let tasks: Task[] = [];
/** Every address read or written, in order */
let asked: string[] = [];
/** What happens on the server before it answers a stop */
let onStop = () => {};

function openReply(path: string, content: string | undefined, signal: AbortSignal) {
    const id = `reply-${replies.length + 1}`;
    const inside = path.split("/")[2]!;
    const request = content === undefined ? undefined : message(`request-${replies.length + 1}`, "user", content);
    let said = "";
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (controller) => void (stream = controller) });
    const emit = (event: StreamEvent) =>
        stream.enqueue(new TextEncoder().encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
    signal.addEventListener("abort", () => stream.error(new DOMException("Aborted", "AbortError")));
    kept[inside] = [...kept[inside]!, ...(request ? [request] : []), message(id, "assistant", "", "streaming")];
    const start = () => emit({ type: "start", ...(request && { request }), reply: message(id, "assistant", "", "streaming") });
    if (!holdStart) start();
    const finish = (status: ChatMessage["status"] = "complete", blocks: Block[] = []) => {
        const reply = { ...message(id, "assistant", said, status), blocks };
        kept[inside] = kept[inside]!.map((m) => (m.id === id ? reply : m));
        emit({ type: "end", reply });
    };
    replies.push({
        path,
        content,
        aborted: () => signal.aborted,
        start: () => act(async () => start()),
        say: (text) =>
            act(async () => {
                said += text;
                emit({ type: "delta", text });
            }),
        finish,
        end: (status, blocks) => act(async () => finish(status, blocks)),
        close: () => act(async () => stream.close()),
        fail: () =>
            act(async () => {
                kept[inside] = kept[inside]!.map((m) => (m.id === id ? message(id, "assistant", said, "interrupted") : m));
                stream.error(new TypeError("network error"));
            }),
        refuse: (code) =>
            act(async () => {
                kept[inside] = kept[inside]!.filter((m) => m.id !== id && m.id !== request?.id);
                stream.enqueue(new TextEncoder().encode(`event: error\ndata: ${JSON.stringify({ type: "error", error: { code } })}\n\n`));
                stream.close();
            }),
    });
    return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
}

/** The page a request asks for, in the order the server gives them */
function page(rows: unknown[], query = new URLSearchParams()) {
    const [page, pageSize] = [Number(query.get("page") ?? 1), Number(query.get("pageSize") ?? 50)];
    return Response.json({ data: rows.slice((page - 1) * pageSize, page * pageSize), pagination: { page, pageSize, total: rows.length } });
}
const missing = () => Response.json({ error: { code: "AI_CONVERSATION_NOT_FOUND" } }, { status: 404 });

async function server(url: string, init: RequestInit = {}) {
    if (offline) throw new TypeError("Failed to fetch");
    const path = url.split("?")[0]!.replace("/api/v1/me/assistant/link", "");
    const query = new URL(url, "http://localhost").searchParams;
    asked.push(path);
    if (path === "/transcriptions") {
        uploads.push(Number(new URL(url, "http://localhost").searchParams.get("seconds")));
        return Response.json({ text: "Who plays the piano?" });
    }
    if (path.startsWith("/tasks/")) return Response.json(tasks[0]);
    if (path === "/conversations" && init.method === "POST") {
        await creation;
        conversations = [...conversations, conversation];
        kept[conversationId] = [];
        return Response.json(conversation, { status: 201 });
    }
    if (path === "/conversations") {
        const words = query.get("q")?.toLowerCase() ?? "";
        return page(
            conversations.filter(({ title }) => title.toLowerCase().includes(words)),
            query,
        );
    }
    if (/^\/conversations\/[^/]+$/.test(path)) {
        const found = conversations.find(({ id }) => path.endsWith(id));
        return found ? Response.json(found) : missing();
    }
    if (path.endsWith("/stop")) {
        onStop();
        // Late enough for the chat to read that end first
        await new Promise((resolve) => setTimeout(resolve, 50));
        const [, , inside, , id] = path.split("/");
        const row = kept[inside!]!.find((m) => m.id === id);
        if (!row) return Response.json({ error: { code: "AI_MESSAGE_NOT_FOUND" } }, { status: 404 });
        if (row.status === "streaming") kept[inside!] = kept[inside!]!.map((m) => (m === row ? { ...m, status: "stopped" } : m));
        return Response.json(kept[inside!]!.find((m) => m.id === id));
    }
    if (init.method === "POST") {
        if (refusal) return Response.json({ error: refusal.error }, { status: refusal.status });
        return openReply(path, (JSON.parse(init.body as string) as { content?: string }).content, init.signal!);
    }
    if (path.endsWith("/messages")) {
        const messages = kept[path.split("/")[2]!];
        if (query.has("page") && lostPages) throw new TypeError("Failed to fetch");
        return messages ? page(messages.toReversed(), query) : missing();
    }
    if (path === "/tasks") {
        const rows = query.get("active") === "true" ? tasks.filter(({ status }) => status === "running" || status === "paused") : tasks;
        return page(rows, query);
    }
    if (path === "") return Response.json({ blockedUntil: null });
    return page([]);
}

const reopen = "Reopen the chat";
/** How many times React changed anything of the chat */
let commits = 0;
/** The chat as a signed-in person has it. */
function Chat({ userId = "ana", ...props }: { voice?: boolean; userId?: string }) {
    return (
        <PrivateReads userId={userId}>
            <Profiler id="chat" onRender={() => void commits++}>
                <LinkChat key={userId} {...props} />
            </Profiler>
        </PrivateReads>
    );
}
function LinkChat({ voice = false }: { voice?: boolean }) {
    const [closed, setClosed] = useState(false);
    const composerRef = useRef<HTMLTextAreaElement | null>(null);
    const chat = useAssistantChat({
        linkId: "link",
        name: "Daniel",
        support: "",
        voice,
        caps: { maxCharacters: 4000, maxAudioSeconds: 90 } as Parameters<typeof useAssistantChat>[0]["caps"],
        blockedUntil: null,
    });
    const close = <button type="button" aria-label={en.AssistantChat.close} onClick={() => setClosed(true)} />;
    return (
        <>
            {closed ? (
                <button type="button" onClick={() => setClosed(false)}>
                    {reopen}
                </button>
            ) : (
                <AssistantWorkspace chat={chat} name="Daniel" churchName="Central" composerRef={composerRef} controls={close} />
            )}
            <Announcer chat={chat} />
        </>
    );
}

/** Every line the chat told a screen reader, in order, the ones it has already taken out included */
let told: string[] = [];
const listen = () => {
    told = [];
    const region = document.querySelector('[aria-live="polite"]')!;
    new MutationObserver((changes) => {
        for (const { addedNodes } of changes) for (const node of addedNodes) told.push(node.textContent ?? "");
    }).observe(region, { childList: true });
};

const composer = <T extends HTMLElement>() => screen.getByRole<T>("textbox", { name: "Message to Daniel" });
const log = () => within(screen.getByRole("log"));
/** What shows around the field, apart from the same text told to a screen reader */
const notices = () => within(screen.getByRole("form", { name: "Message to Daniel" }));
const send = (text: string) => userEvent.type(composer(), text + "{Enter}");
/** Opens the chat on a conversation whose latest reply was interrupted, so it can be retried or written after. */
async function open(props?: { voice?: boolean }) {
    renderWithIntl(<Chat {...props} />);
    await screen.findByText("Half an answer");
}
/** The nth reply the server was asked for, once it was. */
async function reply(n: number) {
    await waitFor(() => expect(replies).toHaveLength(n));
    return replies[n - 1]!;
}

beforeEach(() => {
    replies = [];
    refusal = null;
    onStop = () => {};
    creation = Promise.resolve();
    holdStart = false;
    offline = false;
    lostPages = false;
    tasks = [];
    asked = [];
    window.history.replaceState(null, "", "/");
    uploads = [];
    conversations = [conversation, other];
    kept = {
        [conversationId]: [message("first", "user", "Who preaches?"), message("half", "assistant", "Half an answer", "interrupted")],
        [otherId]: [message("camp", "user", "When is the camp?"), message("july", "assistant", "In July.")],
    };
    vi.stubGlobal("fetch", vi.fn(server));
});
afterEach(() => vi.unstubAllGlobals());

const task = (id: string, title: string, status: Task["status"] = "paused", updatedAt = at) =>
    ({
        id,
        title,
        request: title,
        status,
        conversationId,
        count: 1,
        allowance: 20,
        busy: false,
        steps: [],
        updatedAt,
    }) as unknown as Task;

// On the real clock: faking the intervals here also stops the browser's animation frames for the tests after
it("counts down the wait before the next message, and tells it once", async () => {
    await open();
    listen();
    refusal = { status: 429, error: { code: "AI_RATE_LIMITED", details: { retryAfter: 2 } } };
    await send("Hi");
    const wait = (text: string) =>
        notices().findByText(`Too many messages in a row. You can send again in ${text}.`, {}, { timeout: 1900 });
    expect(await wait("2 seconds")).toBeInTheDocument();
    expect(await wait("1 second")).toBeInTheDocument();
    await waitFor(() => expect(notices().queryByText(/^Too many messages/)).not.toBeInTheDocument(), { timeout: 1900 });
    expect(told.filter((line) => line.startsWith("Too many messages"))).toHaveLength(1);
});

describe("sending a message as the previous reply finishes", () => {
    it("sends once the reply ended, while the server still holds its stream open", async () => {
        await open();
        await send("And the youth?");
        const first = await reply(1);
        await first.say("They meet on Fridays.");
        await first.end();
        await send("At what time?");
        const second = await reply(2);
        expect(second.content).toBe("At what time?");
        expect(composer()).toHaveValue("");

        // The old stream closes while the new reply is being written: it stays in progress.
        await second.say("At seven");
        await first.close();
        expect(await screen.findByRole("button", { name: "Stop reply" })).toBeVisible();
        await second.say(" in the evening.");
        await second.end();
        expect(log().getByText("At seven in the evening.")).toBeVisible();
        expect(screen.queryByRole("button", { name: "Stop reply" })).not.toBeInTheDocument();
    });

    it("sends the next message right after a retried reply ended", async () => {
        await open();
        await userEvent.click(screen.getByRole("button", { name: "Try again" }));
        const retried = await reply(1);
        expect(retried.path).toMatch(/\/messages\/half\/retry$/);
        await retried.say("Complete answer.");
        await retried.end();
        await send("And the youth?");
        expect((await reply(2)).content).toBe("And the youth?");
    });

    it("keeps a message sent during a reply in the composer, says so, and sends it once when the reply ends", async () => {
        await open();
        await send("And the youth?");
        const first = await reply(1);
        await first.say("They meet on Fridays.");
        await send("At what time?");
        expect(composer()).toHaveValue("At what time?");
        expect(notices().getByText("Your message will be sent when Daniel finishes. Edit it to hold it.")).toBeVisible();
        expect(replies).toHaveLength(1);

        await first.end();
        expect((await reply(2)).content).toBe("At what time?");
        expect(composer()).toHaveValue("");
        await first.close();
        await replies[1]!.say("At seven.");
        await replies[1]!.end();
        await replies[1]!.close();
        expect(replies).toHaveLength(2);
        expect(log().getAllByText("At what time?")).toHaveLength(1);
    });

    it("holds a waiting message that was edited", async () => {
        await open();
        await send("And the youth?");
        const first = await reply(1);
        await send("At what time?");
        await userEvent.type(composer(), " And where");
        expect(notices().queryByText(/^Your message will be sent when/)).not.toBeInTheDocument();
        await first.say("They meet on Fridays.");
        await first.end();
        await first.close();
        expect(composer()).toHaveValue("At what time? And where");
        expect(replies).toHaveLength(1);
    });

    it("holds a waiting message when the reply is interrupted, so that reply can still be retried", async () => {
        await open();
        await send("And the youth?");
        const first = await reply(1);
        await send("At what time?");
        await first.say("They meet");
        await first.end("interrupted");
        expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
        expect(composer()).toHaveValue("At what time?");
        expect(replies).toHaveLength(1);
        // Enter sends it now.
        await userEvent.type(composer(), "{Enter}");
        expect((await reply(2)).content).toBe("At what time?");
    });

    it("sends a waiting message when the Person stops the reply, without stopping the new one", async () => {
        await open();
        await send("And the youth?");
        const first = await reply(1);
        await first.say("They meet");
        await send("At what time?");
        // The stopped reply can end on the stream before the answer to the stop arrives.
        onStop = () => first.finish("stopped");
        await userEvent.click(await screen.findByRole("button", { name: "Stop reply" }));
        const second = await reply(2);
        expect(second.content).toBe("At what time?");
        await waitFor(() => expect(first.aborted()).toBe(true));
        expect(second.aborted()).toBe(false);
        await second.say("At seven.");
        await second.end();
        expect(log().getByText("At seven.")).toBeVisible();
    });

    it.each([
        ["AI_BLOCKED", { until: "2999-01-01T00:00:00.000Z" }],
        ["AI_RATE_LIMITED", { retryAfter: 30 }],
    ])("gives the text back when the waiting message is refused with %s", async (code, details) => {
        await open();
        await send("And the youth?");
        const first = await reply(1);
        await send("At what time?");
        refusal = { status: 429, error: { code, details } };
        await first.say("They meet on Fridays.");
        await first.end();
        await waitFor(() => expect(composer()).toHaveValue("At what time?"));
        expect(log().queryByText("At what time?")).not.toBeInTheDocument();
        expect(replies).toHaveLength(1);
    });

    it("creates one conversation when a second message is sent while the first one opens it", async () => {
        conversations = [];
        renderWithIntl(<Chat />);
        await screen.findByText(/^Ask Daniel about/);
        let created = () => {};
        creation = new Promise((resolve) => (created = resolve));
        await send("Who preaches?");
        await send("At what time?");
        await act(async () => created());
        const first = await reply(1);
        expect(first.content).toBe("Who preaches?");
        await first.say("Pastor Ann.");
        await first.end();
        expect((await reply(2)).content).toBe("At what time?");
        expect(conversations).toHaveLength(1);
    });
});

/** Chooses a conversation in the list. */
async function choose(title: string) {
    await userEvent.click(screen.getByRole("button", { name: "Conversations" }));
    await userEvent.click(screen.getByRole("button", { name: title }));
}

describe("changing conversation during a reply", () => {
    it("shows and writes in the other conversation alone, and has every piece on the way back", async () => {
        await open();
        await send("And the youth?");
        const first = await reply(1);
        await first.say("They meet");
        await choose("Youth");
        expect(await screen.findByText("In July.")).toBeVisible();
        await first.say(" on Fridays");
        expect(log().queryByText(/They meet/)).not.toBeInTheDocument();
        expect(log().queryByText("And the youth?")).not.toBeInTheDocument();
        expect(log().queryByText("Daniel is writing…")).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Stop reply" })).not.toBeInTheDocument();

        // Written in while the first reply still arrives
        await send("Who leads it?");
        const second = await reply(2);
        expect(second.path).toBe(`/conversations/${otherId}/messages`);
        await second.say("Ana leads it.");
        await second.end();
        expect(log().getByText("Ana leads it.")).toBeVisible();

        await choose("Sabbath");
        expect(await log().findByText("They meet on Fridays")).toBeVisible();
        expect(log().getAllByText("And the youth?")).toHaveLength(1);
        expect(log().queryByText("Ana leads it.")).not.toBeInTheDocument();
        await first.say(" at seven.");
        await first.end();
        expect(log().getByText("They meet on Fridays at seven.")).toBeVisible();
        expect(screen.queryByRole("button", { name: "Stop reply" })).not.toBeInTheDocument();
    });

    it("keeps an interrupted reply and its announcement out of the other conversation", async () => {
        await open();
        await send("And the youth?");
        const first = await reply(1);
        await first.say("They meet");
        await choose("Youth");
        await screen.findByText("In July.");
        await first.end("complete");
        await first.close();
        expect(screen.queryByText("They meet")).not.toBeInTheDocument();

        await send("Who leads it?");
        const second = await reply(2);
        await choose("Sabbath");
        await second.fail();
        await waitFor(() => expect(log().getByText("They meet")).toBeVisible());
        expect(log().queryByText("When is the camp?")).not.toBeInTheDocument();
        expect(log().queryByText("Who leads it?")).not.toBeInTheDocument();
    });

    it("stops the reply of the conversation shown, and marks it stopped", async () => {
        await open();
        await send("And the youth?");
        const first = await reply(1);
        await first.say("They meet");
        await choose("Youth");
        await screen.findByText("In July.");
        await send("Who leads it?");
        const second = await reply(2);
        await choose("Sabbath");
        await userEvent.click(await screen.findByRole("button", { name: "Stop reply" }));
        expect(await screen.findByText("You stopped this reply.")).toBeVisible();
        await waitFor(() => expect(first.aborted()).toBe(true));
        expect(second.aborted()).toBe(false);
    });

    it("adds nothing to the other conversation when the reply starts late", async () => {
        await open();
        holdStart = true;
        await send("And the youth?");
        const first = await reply(1);
        await choose("Youth");
        await screen.findByText("In July.");
        await first.start();
        await first.say("They meet on Fridays.");
        expect(log().getAllByRole("article")).toHaveLength(2);
        await choose("Sabbath");
        expect(await log().findByText("They meet on Fridays.")).toBeVisible();
        expect(log().getAllByText("And the youth?")).toHaveLength(1);
    });

    it("stays in the conversation chosen while a new one is created", async () => {
        conversations = [other];
        renderWithIntl(<Chat />);
        await screen.findByText("In July.");
        await userEvent.click(screen.getByRole("button", { name: "Conversations" }));
        let created = () => {};
        creation = new Promise((resolve) => (created = resolve));
        await userEvent.click(screen.getByRole("button", { name: "New conversation" }));
        await userEvent.click(screen.getByRole("button", { name: "Youth" }));
        await act(async () => created());
        expect(log().getByText("In July.")).toBeVisible();
    });
});

describe("a message the server does not keep", () => {
    const unsent = "This message was not sent:";

    it("returns to the field when it is too long, and leaves the log", async () => {
        await open();
        refusal = { status: 400, error: { code: "AI_MESSAGE_TOO_LONG" } };
        await send("And the youth?");
        await waitFor(() => expect(composer()).toHaveValue("And the youth?"));
        expect(log().queryByText("And the youth?")).not.toBeInTheDocument();
        expect(notices().queryByText(unsent)).not.toBeInTheDocument();
    });

    it("returns to the field without a connection, and leaves the log", async () => {
        await open();
        offline = true;
        await send("And the youth?");
        await waitFor(() => expect(composer()).toHaveValue("And the youth?"));
        expect(log().queryByText("And the youth?")).not.toBeInTheDocument();
        expect(log().getByText("Half an answer")).toBeVisible();
    });

    it("returns to the field when its conversation could not be created", async () => {
        conversations = [];
        renderWithIntl(<Chat />);
        await screen.findByText(/^Ask Daniel about/);
        offline = true;
        await send("Who preaches?");
        await waitFor(() => expect(composer()).toHaveValue("Who preaches?"));
        expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
    });

    it("returns to the field when it is refused after the reply started", async () => {
        await open();
        await send("And the youth?");
        await (await reply(1)).refuse("AI_REQUEST_TOO_LARGE");
        await waitFor(() => expect(composer()).toHaveValue("And the youth?"));
        expect(log().queryByText("And the youth?")).not.toBeInTheDocument();
    });

    it("cannot be stopped before the reply starts, and returns to the field when the server kept nothing of what was stopped", async () => {
        await open();
        holdStart = true;
        await send("And the youth?");
        const first = await reply(1);
        // Longer than a started reply waits to offer it
        await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
        expect(screen.queryByRole("button", { name: "Stop reply" })).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Send message" })).toHaveAttribute("aria-busy", "true");
        await first.start();
        kept[conversationId] = kept[conversationId]!.slice(0, 2);
        await userEvent.click(await screen.findByRole("button", { name: "Stop reply" }));
        await waitFor(() => expect(composer()).toHaveValue("And the youth?"));
        expect(composer()).toHaveFocus();
    });

    it("stays in the log when the connection drops after the server kept it, before or after the reply began", async () => {
        await open();
        await send("And the youth?");
        await (await reply(1)).fail();
        expect(await log().findByText("And the youth?")).toBeVisible();
        expect(composer()).toHaveValue("");
        holdStart = true;
        await send("At what time?");
        await (await reply(2)).fail();
        await waitFor(() => expect(screen.queryByRole("button", { name: "Stop reply" })).not.toBeInTheDocument());
        expect(log().getByText("At what time?")).toBeVisible();
        expect(composer()).toHaveValue("");
    });

    it("waits beside what was typed since, to be put back or discarded", async () => {
        await open();
        const refuse = async (n: number) => {
            await send("And the youth?");
            const refused = await reply(n);
            await userEvent.type(composer(), "At what time?");
            await refused.refuse("AI_REQUEST_TOO_LARGE");
            expect(await notices().findByText(unsent)).toBeVisible();
            expect(composer()).toHaveValue("At what time?");
        };
        await refuse(1);
        expect(screen.getByText("And the youth?")).toBeVisible();
        expect(log().queryByText("And the youth?")).not.toBeInTheDocument();
        await userEvent.click(screen.getByRole("button", { name: "Put it back" }));
        expect(composer()).toHaveValue("And the youth?\n\nAt what time?");
        expect(composer()).toHaveFocus();
        expect(notices().queryByText(unsent)).not.toBeInTheDocument();

        await userEvent.clear(composer());
        await refuse(2);
        await userEvent.click(screen.getByRole("button", { name: "Discard" }));
        expect(notices().queryByText(unsent)).not.toBeInTheDocument();
        expect(composer()).toHaveValue("At what time?");
        expect(composer()).toHaveFocus();
    });

    it("returns to its own conversation when another one is on screen", async () => {
        await open();
        await send("And the youth?");
        const first = await reply(1);
        await choose("Youth");
        await screen.findByText("In July.");
        await first.refuse("AI_REQUEST_TOO_LARGE");
        expect(composer()).toHaveValue("");
        await choose("Sabbath");
        expect(composer()).toHaveValue("And the youth?");
        expect(log().queryByText("And the youth?")).not.toBeInTheDocument();
    });
});

describe("drafts", () => {
    it("keeps one for each conversation, through the list, Tasks and closing the chat", async () => {
        await open();
        await userEvent.type(composer(), "abc");
        await choose("Youth");
        expect(composer()).toHaveValue("");
        await userEvent.type(composer(), "xyz");
        await choose("Sabbath");
        expect(composer()).toHaveValue("abc");
        await userEvent.click(screen.getByRole("tab", { name: /^Tasks/ }));
        await userEvent.click(screen.getByRole("tab", { name: "Chat" }));
        expect(composer()).toHaveValue("abc");
        await userEvent.click(screen.getByRole("button", { name: "Close" }));
        await userEvent.click(screen.getByRole("button", { name: reopen }));
        expect(composer()).toHaveValue("abc");
        await choose("Youth");
        expect(composer()).toHaveValue("xyz");
    });

    it("keeps what was typed before the conversations arrived", async () => {
        let arrive = () => {};
        const arrived = new Promise<void>((resolve) => (arrive = resolve));
        vi.stubGlobal(
            "fetch",
            vi.fn(async (url: string, init?: RequestInit) => {
                if (url.includes("/conversations?")) await arrived;
                return server(url, init);
            }),
        );
        renderWithIntl(<Chat />);
        await userEvent.type(composer(), "abc");
        await act(async () => arrive());
        await screen.findByText("Half an answer");
        expect(composer()).toHaveValue("abc");
    });

    it("goes with the Person from no conversation to the new one", async () => {
        conversations = [];
        renderWithIntl(<Chat />);
        await screen.findByText(/^Ask Daniel about/);
        await userEvent.type(composer(), "abc");
        await userEvent.click(screen.getByRole("button", { name: "Conversations" }));
        await userEvent.click(screen.getByRole("button", { name: "New conversation" }));
        await waitFor(() => expect(composer()).toHaveValue("abc"));
    });

    it("keeps what is typed while the first message creates its conversation", async () => {
        conversations = [];
        renderWithIntl(<Chat />);
        await screen.findByText(/^Ask Daniel about/);
        let created = () => {};
        creation = new Promise((resolve) => (created = resolve));
        await send("Who preaches?");
        await userEvent.type(composer(), "At what");
        composer<HTMLTextAreaElement>().setSelectionRange(2, 2);
        created();
        await reply(1);
        expect(composer()).toHaveValue("At what");
        // The person goes on writing where they were
        expect(composer<HTMLTextAreaElement>().selectionStart).toBe(2);
    });

    it("keeps the correction of each task", async () => {
        tasks = [task("t1", "Fill January"), task("t2", "Fill February")];
        await open();
        await userEvent.click(screen.getByRole("tab", { name: /^Tasks/ }));
        const correction = (title: string) =>
            within(screen.getAllByRole("article").find((card) => within(card).queryByText(title))!).getByRole("textbox", {
                name: "Describe the revised request",
            });
        await userEvent.type(correction("Fill January"), "Only the choir");
        await userEvent.type(correction("Fill February"), "Not the 5th");
        await userEvent.click(screen.getByRole("tab", { name: "Chat" }));
        await userEvent.click(screen.getByRole("button", { name: "Close" }));
        await userEvent.click(screen.getByRole("button", { name: reopen }));
        await userEvent.click(screen.getByRole("tab", { name: /^Tasks/ }));
        expect(correction("Fill January")).toHaveValue("Only the choir");
        expect(correction("Fill February")).toHaveValue("Not the 5th");
        offline = true;
        await userEvent.click(within(screen.getAllByRole("article")[0]!).getByRole("button", { name: en.AssistantTasks.correct }));
        // Its name is another one while it works
        await within(screen.getAllByRole("article")[0]!).findByRole("button", { name: en.AssistantTasks.correct });
        expect(correction("Fill January")).toHaveValue("Only the choir");
        offline = false;
        await userEvent.click(within(screen.getAllByRole("article")[0]!).getByRole("button", { name: en.AssistantTasks.correct }));
        await waitFor(() => expect(correction("Fill January")).toHaveValue(""));
        expect(correction("Fill February")).toHaveValue("Not the 5th");
    });
});

/** A microphone as browsers have it: a recorder whose tracks end gives what it recorded and stops, by itself. */
function plugMicrophone() {
    let allow!: () => void;
    const allowed = new Promise<void>((resolve) => (allow = resolve));
    const recorders: Recorder[] = [];
    const track = { live: true, stop: () => {} };
    class Recorder {
        static isTypeSupported = () => true;
        state = "inactive";
        mimeType = "audio/webm";
        ondataavailable: ((event: { data: Blob }) => void) | null = null;
        onstop: (() => void) | null = null;
        constructor(readonly stream: MediaStream) {
            recorders.push(this);
        }
        start() {
            this.state = "recording";
            track.stop = () => {
                track.live = false;
                this.stop();
            };
        }
        stop() {
            if (this.state === "inactive") return;
            this.state = "inactive";
            setTimeout(() => {
                this.ondataavailable?.({ data: new Blob(["sound"]) });
                this.onstop?.();
            }, 20);
        }
    }
    track.stop = () => void (track.live = false);
    const getUserMedia = vi.fn(async () => {
        await allowed;
        return { getTracks: () => [track] };
    });
    vi.stubGlobal("MediaRecorder", Recorder);
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator) as object, { mediaDevices: { getUserMedia } }));
    return { allow: () => act(async () => allow()), recorders, track, getUserMedia };
}

describe("recording a voice note", () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const pass = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000));
    beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }));
    afterEach(() => void vi.useRealTimers());
    const microphone = async () => {
        const plugged = plugMicrophone();
        await open({ voice: true });
        await user.click(screen.getByRole("button", { name: "Record a voice note" }));
        return plugged;
    };

    it("starts nothing and releases the microphone when it is allowed after the chat closed", async () => {
        const { allow, recorders, track } = await microphone();
        await user.click(screen.getByRole("button", { name: "Close" }));
        await allow();
        expect(track.live).toBe(false);
        expect(recorders).toHaveLength(0);
        expect(uploads).toEqual([]);
    });

    it.each([
        ["the chat closes", () => screen.getByRole("button", { name: "Close" })],
        ["Tasks opens", () => screen.getByRole("tab", { name: /^Tasks/ })],
        ["the conversations open", () => screen.getByRole("button", { name: "Conversations" })],
    ])("discards the recording when %s", async (_, control) => {
        const { allow, track } = await microphone();
        await allow();
        await pass(3);
        await user.click(control());
        await pass(120);
        expect(track.live).toBe(false);
        expect(uploads).toEqual([]);
    });

    it("asks for the microphone once, however many times the button is pressed", async () => {
        const { allow, recorders, getUserMedia } = await microphone();
        await user.click(screen.getByRole("button", { name: "Record a voice note" }));
        await allow();
        expect(getUserMedia).toHaveBeenCalledTimes(1);
        expect(recorders).toHaveLength(1);
    });

    it("shows the time against the limit, announces the start and stays during a reply", async () => {
        const { allow, track } = await microphone();
        expect(screen.queryByRole("timer")).not.toBeInTheDocument();
        await allow();
        expect(screen.getByText("Recording started. It stops by itself after 90 seconds.")).toBeInTheDocument();
        expect(screen.getByRole("timer")).toHaveTextContent("Recording: 0:00 of 1:30");
        await pass(62);
        expect(screen.getByRole("timer")).toHaveTextContent("Recording: 1:02 of 1:30");

        await user.type(composer(), "And the youth?{Enter}");
        const first = await reply(1);
        await first.say("They meet on Fridays.");
        expect(track.live).toBe(true);
        expect(uploads).toEqual([]);
        await user.click(screen.getByRole("button", { name: "Stop recording" }));
        await waitFor(() => expect(composer()).toHaveValue("Who plays the piano?"));
        expect(track.live).toBe(false);
        expect(uploads).toHaveLength(1);
        expect(screen.queryByRole("timer")).not.toBeInTheDocument();
    });

    it("stops by itself at the limit, with a length the server accepts", async () => {
        const { allow } = await microphone();
        await allow();
        await pass(91);
        await waitFor(() => expect(composer()).toHaveValue("Who plays the piano?"));
        expect(uploads).toEqual([90]);
    });

    it("keeps a transcript under review after Tasks and after closing", async () => {
        const { allow } = await microphone();
        await allow();
        await user.click(screen.getByRole("button", { name: "Stop recording" }));
        await waitFor(() => expect(composer()).toHaveValue("Who plays the piano?"));
        await user.click(screen.getByRole("tab", { name: /^Tasks/ }));
        await user.click(screen.getByRole("tab", { name: "Chat" }));
        await user.click(screen.getByRole("button", { name: "Close" }));
        await user.click(screen.getByRole("button", { name: reopen }));
        expect(composer()).toHaveValue("Who plays the piano?");
        expect(notices().getByText(en.AssistantChat.reviewTranscript)).toBeVisible();
    });

    it("leaves a transcript that joins a waiting message to be reviewed", async () => {
        const { allow } = await microphone();
        await allow();
        await user.type(composer(), "And the youth?{Enter}");
        const first = await reply(1);
        await user.type(composer(), "At what time?{Enter}");
        await user.click(screen.getByRole("button", { name: "Stop recording" }));
        await waitFor(() => expect(composer()).toHaveValue("At what time? Who plays the piano?"));
        await first.say("They meet on Fridays.");
        await first.end();
        expect(composer()).toHaveValue("At what time? Who plays the piano?");
        expect(replies).toHaveLength(1);
    });

    it("explains why it cannot record: no HTTPS, no microphone, or permission refused", async () => {
        // 1. No HTTPS (insecure context / missing mediaDevices)
        vi.stubGlobal("isSecureContext", false);
        vi.stubGlobal("navigator", Object.assign(Object.create(navigator) as object, { mediaDevices: undefined }));
        renderWithIntl(
            <>
                <Chat voice />
                <Toaster theme="light" />
            </>,
        );
        await user.click(await screen.findByRole("button", { name: "Record a voice note" }));
        expect(await screen.findByText(/HTTPS/i)).toBeVisible();

        // 2. No microphone (NotFoundError)
        vi.stubGlobal("isSecureContext", true);
        const notFound = Object.assign(new Error("Requested device not found"), { name: "NotFoundError" });
        const getUserMedia = vi.fn().mockRejectedValueOnce(notFound);
        vi.stubGlobal("navigator", Object.assign(Object.create(navigator) as object, { mediaDevices: { getUserMedia } }));
        await user.click(screen.getByRole("button", { name: "Record a voice note" }));
        expect(await screen.findByText(/no microphone/i)).toBeVisible();

        // 3. Permission refused (NotAllowedError)
        const denied = Object.assign(new Error("Permission denied"), { name: "NotAllowedError" });
        getUserMedia.mockRejectedValueOnce(denied);
        await user.click(screen.getByRole("button", { name: "Record a voice note" }));
        expect(await screen.findByText(/allow the microphone/i)).toBeVisible();
    });

    it("selects a reply and explains how to copy without HTTPS, and returns Copied to Copy on success", async () => {
        // No HTTPS: navigator.clipboard is undefined
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
        await open();
        await user.click(log().getByRole("button", { name: "Copy reply" }));
        expect(log().getByText(/copy it with the keyboard or the browser/i)).toBeVisible();
        expect(window.getSelection()?.toString()).toBe("Half an answer");

        // Working clipboard: announces Copied and returns to Copy after a moment
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
        await user.click(log().getByRole("button", { name: "Copy reply" }));
        expect(writeText).toHaveBeenCalledWith("Half an answer");
        expect(log().getByRole("button", { name: "Copied" })).toBeVisible();
        expect(log().getByRole("status")).toHaveTextContent("Copied");
        await pass(3);
        expect(log().getByRole("button", { name: "Copy reply" })).toBeVisible();
    });
});

describe("the list of conversations", () => {
    const search = () => screen.getByRole("searchbox", { name: "Search conversations" });
    const openList = () => userEvent.click(screen.getByRole("button", { name: "Conversations" }));

    it("filters without touching the open conversation, and closing it clears the search", async () => {
        await open();
        await openList();
        await userEvent.type(search(), "youth");
        await waitFor(() => expect(screen.queryByRole("button", { name: "Sabbath" })).not.toBeInTheDocument());
        expect(screen.getByRole("button", { name: "Youth" })).toBeVisible();
        await userEvent.click(screen.getByRole("button", { name: "Back" }));
        expect(screen.getByRole("log", { name: "Messages in Sabbath" })).toBeVisible();
        expect(log().getByText("Half an answer")).toBeVisible();
        await openList();
        expect(search()).toHaveValue("");
        expect(screen.getByRole("button", { name: "Sabbath" })).toBeVisible();
    });

    it("stays when a link asks for a conversation that was deleted, and nothing else opens in its place", async () => {
        window.history.replaceState(null, "", "/?assistantConversation=7d3e1c52-9a41-4a6d-8a7b-2f7f0c1f9d33");
        renderWithIntl(<Chat />);
        await userEvent.type(composer(), "abc");
        expect(await log().findByText(/^This conversation is not available to you/)).toBeVisible();
        expect(log().queryByText("Half an answer")).not.toBeInTheDocument();
        expect(composer()).toHaveValue("abc");
        await openList();
        expect(screen.getByRole("button", { name: "Sabbath" })).toBeVisible();
        expect(screen.getByRole("button", { name: "Youth" })).toBeVisible();
        await userEvent.click(screen.getByRole("button", { name: "Youth" }));
        expect(await log().findByText("In July.")).toBeVisible();
        expect(log().queryByText(/^This conversation is not available/)).not.toBeInTheDocument();
    });
});

describe("what is read and rendered again", () => {
    const pass = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000));
    beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }));
    afterEach(() => void vi.useRealTimers());
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const openTasks = () => user.click(screen.getByRole("tab", { name: /^Tasks/ }));

    it("asks far less than the limit of 100 a minute with three pages of tasks and one running", async () => {
        tasks = [
            task("t0", "Fill January", "running"),
            ...Array.from({ length: 100 }, (_, n) => task(`t${n + 1}`, `Old ${n + 1}`, "complete")),
        ];
        await open();
        await openTasks();
        for (const shown of [100, 101]) {
            await user.click(screen.getByText(en.AssistantTasks.more));
            await waitFor(() => expect(screen.getAllByText(/^(Fill|Old)/, { selector: "span" })).toHaveLength(shown));
        }
        asked = [];
        // The running one advances at each look
        const steps = setInterval(() => {
            const [first, ...rest] = tasks as [Task, ...Task[]];
            tasks = [{ ...first, count: first.count + 1, updatedAt: new Date(Date.parse(first.updatedAt) + 1000).toISOString() }, ...rest];
        }, 1000);
        await pass(60);
        clearInterval(steps);
        expect(tasks[0]!.count).toBeGreaterThan(50);
        expect(screen.getAllByText(/^(5|6)\d of 20 steps$/)).toHaveLength(1);
        expect(asked.length).toBeLessThan(60);
    });

    it("tells that a task ended, and not what the Person did to it", async () => {
        tasks = [task("t1", "Fill January", "running"), task("t2", "Fill February", "running")];
        await open();
        await openTasks();
        expect(await screen.findAllByRole("article")).toHaveLength(2);
        const later = "2028-12-09T10:05:00.000Z";
        tasks = [task("t1", "Fill January", "paused", later), tasks[1]!];
        await user.click(within(screen.getAllByRole("article")[0]!).getByRole("button", { name: en.AssistantTasks.pause }));
        await pass(3);
        await user.click(screen.getByRole("tab", { name: "Chat" }));
        expect(screen.queryByRole("button", { name: en.AssistantTasks.view })).not.toBeInTheDocument();
        tasks = [task("t2", "Fill February", "complete", "2028-12-09T10:06:00.000Z"), tasks[0]!];
        await pass(3);
        expect(screen.getByRole("button", { name: en.AssistantTasks.view })).toBeVisible();
        expect(screen.getAllByText(/Fill February/)[0]).toBeVisible();
    });

    it("renders nothing when a poll brings nothing new", async () => {
        tasks = [task("t1", "Fill January", "running")];
        await open();
        await pass(5);
        asked = [];
        commits = 0;
        await pass(40);
        expect(asked).toContain("/tasks");
        expect(asked).toContain("/confirmations");
        expect(commits).toBe(0);
    });

    it("renders only the message a piece belongs to, once for the pieces of a frame", async () => {
        await open();
        await user.type(composer(), "And the youth?{Enter}");
        const first = await reply(1);
        await first.say("They");
        await pass(0.1);
        bubbles = 0;
        await act(async () => {
            for (const text of [" meet", " on", " Fridays"]) void first.say(text);
        });
        await pass(0.1);
        expect(log().getByText("They meet on Fridays")).toBeVisible();
        expect(bubbles).toBe(1);
    });
});

it("shows nothing of a person's conversation to the next one, a reply still arriving included", async () => {
    const view = renderWithIntl(<Chat userId="ana" />);
    await screen.findByText("Half an answer");
    await send("And the youth?");
    const first = await reply(1);
    await first.say("They meet");
    conversations = [];
    view.rerender(<Chat userId="ben" />);
    await first.say(" on Fridays");
    await first.end();
    expect(await screen.findByText(/^Ask Daniel about/)).toBeVisible();
    expect(screen.queryByText(/They meet|And the youth|Half an answer/)).not.toBeInTheDocument();
});

describe("sending twice by accident", () => {
    it.each([
        ["a double click", () => userEvent.dblClick(screen.getByRole("button", { name: "Send message" }))],
        [
            "two presses of Space",
            async () => {
                act(() => screen.getByRole("button", { name: "Send message" }).focus());
                await userEvent.keyboard("  ");
            },
        ],
    ])("%s sends the message once and does not stop the reply", async (_, press) => {
        await open();
        await userEvent.type(composer(), "And the youth?");
        await press();
        const first = await reply(1);
        await first.say("They meet on Fridays.");
        expect(asked.filter((path) => path.endsWith("/stop"))).toEqual([]);
        await first.end();
        expect(log().getByText("They meet on Fridays.")).toBeVisible();
        expect(first.aborted()).toBe(false);
        expect(composer()).toHaveValue("");
        expect(replies).toHaveLength(1);
    });
});

describe("the end of a reply, told to a screen reader", () => {
    const table: Block = { type: "table", title: "Choir", columns: ["Name"], rows: [["Ana"]] };
    const confirmation = { type: "confirmation", id: "c1", title: "Remove Mia" } as Extract<Block, { type: "confirmation" }>;
    const ends = () => told.filter((line) => line !== "Daniel is writing…");
    /** Sends a message and ends its reply. */
    async function answer(status?: ChatMessage["status"], blocks?: Block[]) {
        const n = replies.length + 1;
        await send("And the youth?");
        const next = await reply(n);
        await next.say("They meet on Fridays.");
        await next.end(status, blocks);
    }

    it("says once what each contains, the same text twice included, and never the text", async () => {
        await open();
        listen();
        await answer();
        await answer();
        await answer("complete", [table, table, confirmation]);
        expect(ends()).toEqual([
            "Daniel finished the reply.",
            "Daniel finished the reply.",
            "Daniel finished the reply, with a table and a request for approval.",
        ]);
    });

    it("says that it was stopped, was interrupted or lost its connection", async () => {
        await open();
        listen();
        await answer("interrupted");
        await send("At what time?");
        await userEvent.click(await screen.findByRole("button", { name: "Stop reply" }));
        await waitFor(() => expect(ends()).toHaveLength(2));
        await send("Where?");
        await (await reply(3)).fail();
        await waitFor(() => expect(ends()).toHaveLength(3));
        expect(ends()).toEqual([
            "The reply was interrupted before it finished.",
            "The reply was stopped.",
            "The reply was interrupted before it finished.",
        ]);
    });

    it("says it with the chat closed too, and names the conversation when another one is on screen", async () => {
        await open();
        listen();
        await send("And the youth?");
        const first = await reply(1);
        await userEvent.click(screen.getByRole("button", { name: "Close" }));
        await first.say("They meet on Fridays.");
        await first.end("complete", [table]);
        expect(ends()).toEqual(["Daniel finished the reply, with a table."]);

        await userEvent.click(screen.getByRole("button", { name: reopen }));
        await send("At what time?");
        const second = await reply(2);
        await choose("Youth");
        await second.end();
        expect(ends().at(-1)).toBe("In “Sabbath”: Daniel finished the reply.");
    });

    it("says each notice of the composer and each task that ended once", async () => {
        await open();
        listen();
        await send("And the youth?");
        const first = await reply(1);
        await send("At what time?");
        expect(ends()).toEqual(["Your message will be sent when Daniel finishes. Edit it to hold it."]);
        await userEvent.type(composer(), "{Backspace}");
        await first.end();
        expect(ends()).toHaveLength(2);
    });
});

describe("a long history", () => {
    /** Messages one minute apart, the first of them on December 1 */
    const history = (count: number) =>
        Array.from({ length: count }, (_, n) => ({
            ...message(`m${n + 1}`, n % 2 ? "assistant" : "user", `Message ${n + 1}`),
            createdAt: new Date(Date.UTC(2028, 11, 1, 8, n)).toISOString(),
        }));
    const contents = () =>
        log()
            .getAllByText(/^Message \d+$/)
            .map((row) => row.textContent);
    const numbered = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, n) => `Message ${from + n}`);
    const earlier = () => screen.queryByText("Show earlier messages");

    it("reaches the first of 250 messages, in order, and gives the focus to the first new one", async () => {
        kept[conversationId] = history(250);
        renderWithIntl(<Chat />);
        await screen.findByText("Message 250");
        expect(contents()).toEqual(numbered(151, 250));
        await userEvent.click(earlier()!);
        await screen.findByText("Message 51");
        expect(contents()).toEqual(numbered(51, 250));
        expect(screen.getByText("Message 150").closest("article")).toHaveFocus();
        await userEvent.click(earlier()!);
        await screen.findByText("Message 1");
        expect(contents()).toEqual(numbered(1, 250));
        expect(screen.getByText("Message 50").closest("article")).toHaveFocus();
        expect(earlier()).not.toBeInTheDocument();
    });

    it("loses none when a reply moves every page and only the latest one is read again", async () => {
        kept[conversationId] = history(250);
        renderWithIntl(<Chat />);
        await screen.findByText("Message 250");
        await userEvent.click(earlier()!);
        await screen.findByText("Message 51");
        lostPages = true;
        await send("And the youth?");
        const first = await reply(1);
        await first.say("They meet on Fridays.");
        asked = [];
        await first.end();
        await waitFor(() => expect(asked).toContain(`/conversations/${conversationId}/messages`));
        await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(contents()).toEqual(numbered(51, 250));
        expect(log().getAllByText("And the youth?")).toHaveLength(1);
        expect(log().getByText("They meet on Fridays.")).toBeVisible();
    });

    it("reads back during a reply", async () => {
        kept[conversationId] = history(150);
        renderWithIntl(<Chat />);
        await screen.findByText("Message 150");
        await send("And the youth?");
        const first = await reply(1);
        await first.say("They meet");
        await userEvent.click(earlier()!);
        await screen.findByText("Message 1");
        await first.say(" on Fridays.");
        await first.end();
        expect(await log().findByText("They meet on Fridays.")).toBeVisible();
        expect(contents()).toEqual(numbered(1, 150));
    });

    it("says that earlier messages could not be loaded, and asks for them again", async () => {
        kept[conversationId] = history(150);
        renderWithIntl(<Chat />);
        await screen.findByText("Message 150");
        lostPages = true;
        await userEvent.click(earlier()!);
        expect(await screen.findByText("Earlier messages could not be loaded. Try again.")).toBeVisible();
        lostPages = false;
        await userEvent.click(earlier()!);
        expect(await screen.findByText("Message 1")).toBeVisible();
        expect(contents()).toHaveLength(150);
    });

    it("offers nothing earlier when all of them are here", async () => {
        kept[conversationId] = history(100);
        renderWithIntl(<Chat />);
        await screen.findByText("Message 1");
        expect(earlier()).not.toBeInTheDocument();
    });

    // By text: the names of hundreds of buttons are slow to work out in jsdom
    const row = (title: string) => screen.queryByText(title)?.closest("button") ?? null;
    const many = (title: string, count: number) =>
        Array.from({ length: count }, (_, n) => ({ ...conversation, id: `${title}-${n + 1}`, title: `${title} ${n + 1}` }));

    it("shows the conversations past the first 100, and gives the focus to the first new one", async () => {
        conversations = [conversation, ...many("Choir", 104)];
        await open();
        await userEvent.click(screen.getByText("Conversations"));
        expect(row("Choir 99")).toBeVisible();
        expect(row("Choir 100")).toBeNull();
        await userEvent.click(screen.getByText("Show more conversations"));
        await screen.findByText("Choir 104");
        expect(row("Choir 100")).toHaveFocus();
        expect(screen.queryByText("Show more conversations")).not.toBeInTheDocument();
    });

    it("goes past the first 100 of a search too", async () => {
        conversations = [conversation, ...many("Choir", 104)];
        await open();
        await userEvent.click(screen.getByText("Conversations"));
        await userEvent.click(screen.getByPlaceholderText("Search conversations…"));
        await userEvent.paste("choir");
        await waitFor(() => expect(row("Sabbath")).toBeNull());
        expect(row("Choir 101")).toBeNull();
        await userEvent.click(screen.getByText("Show more conversations"));
        expect(await screen.findByText("Choir 104")).toBeVisible();
    });

    it("shows the date of a message from another day, in the reader's format, and only the hour of today's", async () => {
        const now = new Date();
        const today = { ...message("now", "assistant", "Just now"), createdAt: now.toISOString() };
        kept[conversationId] = [{ ...message("old", "user", "Last month"), createdAt: "2026-04-03T09:05:00.000Z" }, today];
        renderWithIntl(<Chat />);
        await screen.findByText("Just now");
        expect(log().getByRole("article", { name: "You · Apr 3, 2026, 9:05 AM" })).toBeVisible();
        expect(log().getByRole("article", { name: /^Daniel · \d+:\d\d [AP]M$/ })).toBeVisible();
    });
});
