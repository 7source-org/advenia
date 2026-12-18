import { expect, it } from "vitest";
import { replyPage } from "./whatsapp-parts";

it("keeps five paragraphs in order, with a continuation inside part three", () => {
    const lines = Array.from({ length: 5 }, (_, i) => String(i).repeat(3700));
    const first = replyPage(lines.join("\n\n"), "continue");
    expect(first.parts).toEqual([lines[0], lines[1], lines[2] + "\n\ncontinue"]);
    expect(replyPage(first.rest, "continue")).toEqual({ parts: lines.slice(3), rest: "" });
});
it("bounds a single long line without breaking a surrogate pair or dropping the end", () => {
    const text = "a" + "🌱".repeat(7600);
    const { parts, rest } = replyPage(text, "continue");
    expect(parts).toHaveLength(3);
    expect(parts.every((p) => p.length <= 3800 && !/[\uD800-\uDBFF]$/.test(p))).toBe(true);
    expect(parts.join("").replace("\n\ncontinue", "") + rest).toBe(text);
    expect(replyPage("b".repeat(11400), "continue").rest).toBe("");
});
