// Client for the assistant's API (/api/v1/me/assistant/{link}): the web chat uses the same endpoints as any other session
// client. What it shows is read through `usePrivateRead`, at `chatPaths`; the rest, and the replies, are here.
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
import { readFailure, versionHeader } from "@/lib/api/browser";

export type ChatMessage = MessageJson;
export type Conversation = ConversationJson;
export type Confirmation = ConfirmationJson;
export type { PageContext };
/** What the chat shows about the screen it was opened from: ids for the server, a label for the person. */
export type AttachedContext = PageContext & { subject: "service" | "ministry" | "schedule" };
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
    const { status, code, details } = await readFailure(response);
    return new ChatApiError(status, code, details as ChatApiError["details"]);
}

/** The addresses of what the chat reads again and again, each a key of the person's cache. */
export function chatPaths(linkId: string) {
    const base = `/api/v1/me/assistant/${linkId}`;
    const after = (page: number) => (page > 1 ? "&page=" + page : "");
    return {
        conversations: (search = "", page = 1) =>
            `${base}/conversations?pageSize=100${search && "&q=" + encodeURIComponent(search)}${after(page)}`,
        conversation: (id: string) => `${base}/conversations/${id}`,
        /** Newest first: the first page is the latest ones, where a reply is written */
        messages: (id: string, page = 1) => `${base}/conversations/${id}/messages?pageSize=100${after(page)}`,
        tasks: (page: number, active = false) => `${base}/tasks?pageSize=50&page=${page}&active=${active}`,
        task: (id: string) => `${base}/tasks/${id}`,
        recentConfirmations: `${base}/confirmations?status=all&pageSize=50`,
        openConfirmations: (page: number) => `${base}/confirmations?status=open&pageSize=50&page=${page}`,
    };
}

export function chatApi(linkId: string) {
    const base = `/api/v1/me/assistant/${linkId}/conversations`;
    async function call<T>(path: string, init: RequestInit & { version?: string } = {}): Promise<T> {
        const { version, ...rest } = init;
        const response = await fetch(base + path, {
            ...rest,
            headers: { "Content-Type": "application/json", ...(version && versionHeader(version)) },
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
        control: (id: string, input: TaskControl) => resourceRequest<Task>("/" + id, "POST", input, "tasks"),
        transcribe,
        approve: (id: string) => resourceRequest<Confirmation>(`/${id}/approve`, "POST"),
        approveSecurely: (id: string, secrets: Record<string, string>, acknowledged?: boolean) =>
            resourceRequest<Confirmation>(`/${id}/approve-authenticated`, "POST", { secrets, acknowledged }),
        reject: (id: string) => resourceRequest<Confirmation>(`/${id}/reject`, "POST"),
        create: () => call<Conversation>("", { method: "POST", body: "{}" }),
        update: (c: Conversation, change: { title?: string; pinned?: boolean }) =>
            call<Conversation>(`/${c.id}`, { method: "PATCH", version: c.updatedAt, body: JSON.stringify(change) }),
        remove: (id: string, keep?: boolean) => call<void>(`/${id}${keep === undefined ? "" : "?keepTasks=" + keep}`, { method: "DELETE" }),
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
export type ChatApi = ReturnType<typeof chatApi>;
