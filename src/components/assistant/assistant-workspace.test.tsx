import { useRef } from "react";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { AssistantWorkspace } from "./assistant-workspace";
import type { ChatMessage, StreamEvent } from "./chat-api";
import { useAssistantChat } from "./use-assistant-chat";

const conversationId = "0b8f0f5e-8f0e-4a53-9c56-0d7f3a1f4b11";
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
    say: (text: string) => Promise<void>;
    /** Ends the reply from inside the server, where `act` is already running */
    finish: (status?: ChatMessage["status"]) => void;
    end: (status?: ChatMessage["status"]) => Promise<void>;
    close: () => Promise<void>;
};
let replies: Reply[] = [];
/** The messages the server keeps, oldest first */
let kept: ChatMessage[] = [];
/** Answers the next message with an error instead of a reply */
let refusal: { status: number; error: { code: string; details?: object } } | null = null;
const conversation = { id: conversationId, title: "Sabbath", pinned: false, createdAt: at, updatedAt: at };
let conversations: (typeof conversation)[] = [];
/** Settles when the server may answer the creation of a conversation */
let creation: Promise<void> = Promise.resolve();
/** What happens on the server before it answers a stop */
let onStop = () => {};

function openReply(path: string, content: string | undefined, signal: AbortSignal) {
    const id = `reply-${replies.length + 1}`;
    const request = content === undefined ? undefined : message(`request-${replies.length + 1}`, "user", content);
    let said = "";
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (controller) => void (stream = controller) });
    const emit = (event: StreamEvent) =>
        stream.enqueue(new TextEncoder().encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
    signal.addEventListener("abort", () => stream.error(new DOMException("Aborted", "AbortError")));
    kept = [...kept, ...(request ? [request] : []), message(id, "assistant", "", "streaming")];
    emit({ type: "start", ...(request && { request }), reply: message(id, "assistant", "", "streaming") });
    const finish = (status: ChatMessage["status"] = "complete") => {
        const reply = message(id, "assistant", said, status);
        kept = kept.map((m) => (m.id === id ? reply : m));
        emit({ type: "end", reply });
    };
    replies.push({
        path,
        content,
        aborted: () => signal.aborted,
        say: (text) =>
            act(async () => {
                said += text;
                emit({ type: "delta", text });
            }),
        finish,
        end: (status) => act(async () => finish(status)),
        close: () => act(async () => stream.close()),
    });
    return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
}

const page = (data: unknown[]) => Response.json({ data, pagination: { page: 1, pageSize: 50, total: data.length } });

async function server(url: string, init: RequestInit = {}) {
    const path = url.split("?")[0]!.replace("/api/v1/me/assistant/link", "");
    if (path === "/conversations" && init.method === "POST") {
        await creation;
        conversations = [...conversations, conversation];
        return Response.json(conversation, { status: 201 });
    }
    if (path === "/conversations") return page(conversations);
    if (path.endsWith("/stop")) {
        onStop();
        // Late enough for the chat to read that end first
        await new Promise((resolve) => setTimeout(resolve, 50));
        return Response.json(kept.find((m) => m.status === "stopped"));
    }
    if (init.method === "POST") {
        if (refusal) return Response.json({ error: refusal.error }, { status: refusal.status });
        return openReply(path, (JSON.parse(init.body as string) as { content?: string }).content, init.signal!);
    }
    if (path.endsWith("/messages")) return page(kept.toReversed());
    if (path === "") return Response.json({ blockedUntil: null });
    return page([]);
}

function Chat() {
    const composerRef = useRef<HTMLTextAreaElement | null>(null);
    const chat = useAssistantChat({
        linkId: "link",
        name: "Daniel",
        support: "",
        voice: false,
        caps: { maxCharacters: 4000 } as Parameters<typeof useAssistantChat>[0]["caps"],
        blockedUntil: null,
    });
    return <AssistantWorkspace chat={chat} name="Daniel" churchName="Central" composerRef={composerRef} />;
}

const composer = () => screen.getByRole("textbox", { name: "Message to Daniel" });
const log = () => within(screen.getByRole("log"));
const send = (text: string) => userEvent.type(composer(), text + "{Enter}");
/** Opens the chat on a conversation whose latest reply was interrupted, so it can be retried or written after. */
async function open() {
    renderWithIntl(<Chat />);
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
    conversations = [conversation];
    kept = [message("first", "user", "Who preaches?"), message("half", "assistant", "Half an answer", "interrupted")];
    vi.stubGlobal("fetch", vi.fn(server));
});
afterEach(() => vi.unstubAllGlobals());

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
        expect(screen.getByRole("button", { name: "Stop reply" })).toBeVisible();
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
        expect(screen.getByText("Your message will be sent when Daniel finishes. Edit it to hold it.")).toBeVisible();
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
        expect(screen.queryByText(/^Your message will be sent when/)).not.toBeInTheDocument();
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
        await userEvent.click(screen.getByRole("button", { name: "Stop reply" }));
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
        kept = [];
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
