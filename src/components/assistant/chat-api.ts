// Client for the assistant's conversation API (/api/v1/me/assistant/{link}/conversations): the web chat uses the same
// endpoints as any other session client.
import type {
    Task,
    TaskControl,
    AccessJson,
    Block,
    ConfirmationJson,
    ConversationJson,
    MessageJson,
    PageContext,
} from "@/features/assistant/schemas";

export type ChatMessage = MessageJson;
export type Conversation = ConversationJson;
export type Confirmation = ConfirmationJson;
export type { PageContext };
export type StreamEvent =
    | { type: "start"; request?: ChatMessage; reply: ChatMessage }
    | { type: "delta"; text: string }
    | { type: "block"; block: Block }
    | { type: "end"; reply: ChatMessage }
    | { type: "error"; error: { code: string } };

/** An error answer of the API, with its code for `Errors.codes`. */
export class ChatApiError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        readonly details?: { until?: string; retryAfter?: number; replacedById?: string | null },
    ) {
        super(code);
    }
}

/** The API's error answer as a `ChatApiError` (its body may be missing or not JSON). */
async function failure(response: Response) {
    const body = await response.json().catch(() => null);
    return new ChatApiError(response.status, body?.error?.code ?? "internal", body?.error?.details);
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
        if (!response.ok) throw await failure(response);
        if (response.status === 204) return undefined as T;
        return (await response.json()) as T;
    }
    /** Posts and reads the Server-Sent Events of a reply as they arrive. */
    async function* events(path: string, body: unknown, signal: AbortSignal): AsyncGenerator<StreamEvent> {
        const response = await fetch(base + path, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
            body: JSON.stringify(body ?? {}),
            signal,
        });
        if (!response.ok || !response.body) throw await failure(response);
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
        if (!response.ok) throw await failure(response);
        return (await response.json()) as AccessJson;
    }
    /** A recorded voice note's transcript, for the Person to review before sending. */
    async function transcribe(audio: Blob, seconds: number) {
        const response = await fetch(`/api/v1/me/assistant/${linkId}/transcriptions?seconds=${Math.max(1, Math.ceil(seconds))}`, {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream" },
            body: audio,
        });
        if (!response.ok) throw await failure(response);
        return ((await response.json()) as { text: string }).text;
    }
    /** Confirmations of this Link (`/confirmations`): what awaits the Person's approval and what became of it. */
    async function resourceRequest<T>(path: string, method = "GET", body?: unknown, resource = "confirmations"): Promise<T> {
        const response = await fetch(`/api/v1/me/assistant/${linkId}/${resource}${path}`, {
            method,
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        if (!response.ok) throw await failure(response);
        return (await response.json()) as T;
    }
    return {
        access,
        conversation: (id: string) => call<Conversation>("/" + id),
        task: (id: string) => resourceRequest<Task>("/" + id, "GET", undefined, "tasks"),
        tasks: (page = 1, active = false) =>
            resourceRequest<{ data: Task[]; pagination: { total: number } }>(
                `?pageSize=50&page=${page}&active=${active}`,
                "GET",
                undefined,
                "tasks",
            ),
        control: (id: string, input: TaskControl) => resourceRequest<Task>("/" + id, "POST", input, "tasks"),
        transcribe,
        async confirmations() {
            type Page = { data: Confirmation[]; pagination: { total: number } };
            const recent = await resourceRequest<Page>("?status=all&pageSize=50");
            if (recent.pagination.total <= 50) return recent.data;
            const rows = new Map(recent.data.map((row) => [row.id, row]));
            for (let page = 1; ; page++) {
                const open = await resourceRequest<Page>(`?status=open&pageSize=50&page=${page}`);
                for (const row of open.data) rows.set(row.id, row);
                if (page * 50 >= open.pagination.total || !open.data.length) break;
            }
            return [...rows.values()];
        },
        approve: (id: string) => resourceRequest<Confirmation>(`/${id}/approve`, "POST"),
        approveSecurely: (id: string, secrets: Record<string, string>, acknowledged?: boolean) =>
            resourceRequest<Confirmation>(`/${id}/approve-authenticated`, "POST", { secrets, acknowledged }),
        reject: (id: string) => resourceRequest<Confirmation>(`/${id}/reject`, "POST"),
        list: (q: string) => call<{ data: Conversation[] }>(`?pageSize=100${q ? "&q=" + encodeURIComponent(q) : ""}`).then((r) => r.data),
        create: () => call<Conversation>("", { method: "POST", body: "{}" }),
        update: (c: Conversation, change: { title?: string; pinned?: boolean }) =>
            call<Conversation>(`/${c.id}`, { method: "PATCH", version: c.updatedAt, body: JSON.stringify(change) }),
        remove: (id: string, keep?: boolean) => call<void>(`/${id}${keep === undefined ? "" : "?keepTasks=" + keep}`, { method: "DELETE" }),
        messages: (id: string) => call<{ data: ChatMessage[] }>(`/${id}/messages?pageSize=100`).then((r) => r.data.toReversed()),
        send: (id: string, content: string, context: PageContext | undefined, signal: AbortSignal, background?: boolean) =>
            events(`/${id}/messages`, { content, context, background }, signal),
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
