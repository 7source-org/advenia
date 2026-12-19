// Deterministic per-turn context budget: framing, tool schemas and the current request always go in; older turns
// fill what is left, newest first, and an oversized older turn is cut with an explicit marker.

export type Turn = { role: "user" | "assistant"; content: string };
export const truncatedMarker = "\n[…truncated]";
const charsPerToken = 4;
const minimumKept = 64;
export const estimateTokens = (text: string) => Math.ceil(text.length / charsPerToken);
/** Tokens a text of this many characters is estimated to take. */
export const tokensOfLength = (characters: number) => Math.ceil(characters / charsPerToken);

type Budget = {
    /** The model's effective context window, in tokens */
    window: number;
    /** Tokens kept free for the reply */
    output: number;
    /** Tokens taken by required tool schemas */
    reserve?: number;
    system: string;
    history: Turn[];
    current: string;
};

/** The turns to send, or null when the framing and the current request alone do not fit. */
export function fitContext({ window, output, reserve = 0, system, history, current }: Budget) {
    let room = window - output - reserve - estimateTokens(system) - estimateTokens(current);
    if (room < 0) return null;
    // One older turn takes at most half the room left, so it never crowds out everything before it, and a cut turn
    // keeps enough of itself to be useful.
    const cap = Math.floor(room / 2);
    const kept: Turn[] = [];
    for (const turn of history.toReversed()) {
        let content = turn.content;
        if (estimateTokens(content) > cap) {
            const length = cap * charsPerToken - truncatedMarker.length;
            if (cap < minimumKept) break;
            content = content.slice(0, length) + truncatedMarker;
        }
        const cost = estimateTokens(content);
        if (cost > room) break;
        room -= cost;
        kept.unshift({ role: turn.role, content });
    }
    // Providers expect the conversation to open with the person's message.
    while (kept[0]?.role === "assistant") kept.shift();
    return { messages: [...kept, { role: "user" as const, content: current }], dropped: history.length - kept.length };
}

/** The most of a tool's output one step may add: an eighth of the window, never under 256 tokens. */
export const toolOutputCap = (window: number) => Math.max(256, Math.floor(window / 8));

/**
 * A tool's output cut to at most `maxTokens`, at the last line break that fits when there is one, with an explicit
 * marker that says how much was left out. Deterministic: the same output and cap always give the same text.
 */
export function truncateOutput(text: string, maxTokens: number) {
    if (estimateTokens(text) <= maxTokens) return text;
    const marker = (left: number) => `\n[…truncated: ${left} more characters not shown]`;
    const room = Math.max(0, maxTokens * charsPerToken - marker(text.length).length);
    const slice = text.slice(0, room);
    const line = slice.lastIndexOf("\n");
    const kept = line > room / 2 ? slice.slice(0, line) : slice;
    return kept + marker(text.length - kept.length);
}
