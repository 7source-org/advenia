import { describe, expect, it } from "vitest";
import { fitContext, toolOutputCap, truncatedMarker, truncateOutput } from "./budget";

// Tokens are estimated as one per 4 characters (rounded up): "x".repeat(400) is 100 tokens.
const text = (tokens: number, letter = "x") => letter.repeat(tokens * 4);
const turn = (role: "user" | "assistant", tokens: number, letter: string) => ({ role, content: text(tokens, letter) });

describe("fitContext", () => {
    it("keeps the whole conversation when it fits", () => {
        const history = [turn("user", 10, "a"), turn("assistant", 10, "b")];
        const fitted = fitContext({ window: 1000, output: 200, system: text(50), history, current: text(10, "c") });
        expect(fitted).toEqual({ messages: [...history, { role: "user", content: text(10, "c") }], dropped: 0 });
    });

    it("drops the oldest turns first, never the framing or the current request", () => {
        const history = [turn("user", 100, "a"), turn("assistant", 100, "b"), turn("user", 100, "c"), turn("assistant", 100, "d")];
        // 1000 - 200 output = 800: framing 350 + current 100 leaves 350, three 100-token turns fit and the oldest goes.
        // A reply that leads the history has no question before it, so it goes too.
        const fitted = fitContext({ window: 1000, output: 200, system: text(350), history, current: text(100, "e") });
        expect(fitted?.messages.map((m) => m.content[0])).toEqual(["c", "d", "e"]);
        expect(fitted?.dropped).toBe(2);
    });

    it("truncates an oversized older reply with an explicit marker instead of dropping everything", () => {
        const history = [turn("user", 10, "a"), turn("assistant", 2000, "b")];
        const fitted = fitContext({ window: 2000, output: 400, system: text(100), history, current: text(10, "c") });
        const reply = fitted!.messages[1]!.content;
        expect(reply.endsWith(truncatedMarker)).toBe(true);
        expect(reply.length).toBeLessThan(2000 * 4);
        expect(fitted!.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    });

    it("reserves room for tool schemas and never keeps a uselessly small fragment", () => {
        const history = [turn("user", 100, "a"), turn("assistant", 100, "b")];
        const budget = { window: 1000, output: 200, system: text(100), history, current: text(100, "c") };
        expect(fitContext(budget)?.messages.map((m) => m.content[0])).toEqual(["a", "b", "c"]);
        // 50 tokens left: too little to cut a 100-token turn down to.
        expect(fitContext({ ...budget, reserve: 550 })?.messages.map((m) => m.content[0])).toEqual(["c"]);
    });

    it("refuses when the framing and the current request alone overflow", () => {
        expect(fitContext({ window: 1000, output: 200, system: text(500), history: [], current: text(301) })).toBeNull();
        expect(fitContext({ window: 1000, output: 200, system: text(500), history: [], current: text(300) })).not.toBeNull();
    });
});

describe("truncateOutput", () => {
    it("keeps an output that fits whole", () => {
        expect(truncateOutput(text(100), 100)).toBe(text(100));
    });

    it("cuts at the last line that fits and says how much was left out, the same way every time", () => {
        const output = Array.from({ length: 50 }, (_, i) => `line ${String(i).padStart(2, "0")} ${"x".repeat(30)}`).join("\n");
        const cut = truncateOutput(output, 100);
        expect(cut).toBe(truncateOutput(output, 100));
        expect(cut.length).toBeLessThanOrEqual(400);
        const [kept, marker] = cut.split("\n[…truncated: ");
        expect(output.startsWith(kept!)).toBe(true);
        expect(kept!.endsWith("x")).toBe(true);
        expect(marker).toBe(`${output.length - kept!.length} more characters not shown]`);
    });

    it("cuts a single long line where the room ends", () => {
        const cut = truncateOutput(text(1000), 100);
        expect(cut).toMatch(/^x+\n\[…truncated: \d+ more characters not shown\]$/);
        expect(cut.length).toBeLessThanOrEqual(400);
    });

    it("gives each tool output an eighth of the window, never under 256 tokens", () => {
        expect(toolOutputCap(128000)).toBe(16000);
        expect(toolOutputCap(1024)).toBe(256);
    });
});
