// Client for the assistant's conversation API (/api/v1/me/assistant/{link}/conversations): the web chat uses the same
// endpoints as any other session client.
import type { AccessJson, ConversationJson, MessageJson, PageContext } from "@/features/assistant/schemas";

export type ChatMessage = MessageJson;
export type Conversation = ConversationJson;
export type { PageContext };
export type StreamEvent =
    | { type: "start"; request?: ChatMessage; reply: ChatMessage }
    | { type: "delta"; text: string }
    | { type: "end"; reply: ChatMessage }
    | { type: "error"; error: { code: string } };

/** An error answer of the API, with its code for `Errors.codes`. */
export class ChatApiError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        readonly details?: { until?: string },
    ) {
        super(code);
    }
}

/** `If-Match` for a row read as JSON: the format of `etagOf` (`@/lib/api/concurrency`, server-only). */
const etag = (updatedAt: string) => `"${Date.parse(updatedAt)}"`;

export function chatApi(linkId: string) {
    const base = `/api/v1/me/assistant/${linkId}/conversations`;
    async function call<T>(path: string, init: RequestInit & { version?: string } = {}): Promise<T> {
        const { version, ...rest } = init;
        const response = await fetch(base + path, {
            ...rest,
            headers: { "Content-Type": "application/json", ...(version ? { "If-Match": etag(version) } : {}) },
        });
        if (response.status === 204) return undefined as T;
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new ChatApiError(response.status, body?.error?.code ?? "internal", body?.error?.details);
        return body as T;
    }
    /** Posts and reads the Server-Sent Events of a reply as they arrive. */
    async function* events(path: string, body: unknown, signal: AbortSignal): AsyncGenerator<StreamEvent> {
        const response = await fetch(base + path, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
            body: JSON.stringify(body ?? {}),
            signal,
        });
        if (!response.ok || !response.body) {
            const error = await response.json().catch(() => null);
            throw new ChatApiError(response.status, error?.error?.code ?? "internal", error?.error?.details);
        }
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        for (;;) {
            const { value, done } = await reader.read();
            if (done) return;
            buffer += value;
            let end;
            while ((end = buffer.indexOf("\n\n")) >= 0) {
                const frame = buffer.slice(0, end);
                buffer = buffer.slice(end + 2);
                const data = frame
                    .split("\n")
                    .filter((line) => line.startsWith("data: "))
                    .map((line) => line.slice(6))
                    .join("\n");
                if (data) yield JSON.parse(data) as StreamEvent;
            }
        }
    }
    /** The Link's assistant state: its caps, whether voice notes can be transcribed and an active block. */
    async function access() {
        const response = await fetch(`/api/v1/me/assistant/${linkId}`, { cache: "no-store" });
        if (!response.ok) throw new ChatApiError(response.status, "internal");
        return (await response.json()) as AccessJson;
    }
    /** A recorded voice note's transcript, for the Person to review before sending. */
    async function transcribe(audio: Blob, seconds: number) {
        const response = await fetch(`/api/v1/me/assistant/${linkId}/transcriptions?seconds=${Math.max(1, Math.ceil(seconds))}`, {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream" },
            body: audio,
        });
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new ChatApiError(response.status, body?.error?.code ?? "internal", body?.error?.details);
        return (body as { text: string }).text;
    }
    return {
        access,
        transcribe,
        list: (q: string) => call<{ data: Conversation[] }>(`?pageSize=100${q ? "&q=" + encodeURIComponent(q) : ""}`).then((r) => r.data),
        create: () => call<Conversation>("", { method: "POST", body: "{}" }),
        update: (c: Conversation, change: { title?: string; pinned?: boolean }) =>
            call<Conversation>(`/${c.id}`, { method: "PATCH", version: c.updatedAt, body: JSON.stringify(change) }),
        remove: (id: string) => call<void>(`/${id}`, { method: "DELETE" }),
        messages: (id: string) => call<{ data: ChatMessage[] }>(`/${id}/messages?pageSize=100`).then((r) => r.data.toReversed()),
        send: (id: string, content: string, context: PageContext | undefined, signal: AbortSignal) =>
            events(`/${id}/messages`, { content, context }, signal),
        retry: (id: string, messageId: string, signal: AbortSignal) => events(`/${id}/messages/${messageId}/retry`, null, signal),
        stop: (id: string, messageId: string) => call<ChatMessage>(`/${id}/messages/${messageId}/stop`, { method: "POST" }),
        rate: (id: string, message: ChatMessage, rating: 1 | -1 | null) =>
            call<ChatMessage>(`/${id}/messages/${message.id}`, {
                method: "PATCH",
                version: message.updatedAt,
                body: JSON.stringify({ rating }),
            }),
    };
}
