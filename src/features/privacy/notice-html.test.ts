import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { noticeTextLength, sanitizeNoticeHtml } from "./notice-html";

const unsafeFragmentArb = fc.oneof(
    fc.string({ maxLength: 120 }),
    fc.string({ maxLength: 40 }).map((s) => `<script>${s}</script><p>ok</p>`),
    fc.string({ maxLength: 40 }).map((s) => `<img src="x" onerror="${s}">`),
    fc.string({ maxLength: 40 }).map((s) => `<a href="javascript:${s}" onclick="evil()">link</a>`),
    fc.string({ maxLength: 40 }).map((s) => `<a href="data:text/html,${s}">data</a>`),
    fc.string({ maxLength: 40 }).map((s) => `<a href="//evil.example/${s}">proto</a>`),
    fc.string({ maxLength: 40 }).map((s) => `<style>${s}</style><b>${s}</b><i>em</i><h1>H</h1>`),
);

describe("notice-html properties", () => {
    it("is idempotent for any HTML input", () => {
        fc.assert(
            fc.property(unsafeFragmentArb, (html) => {
                const once = sanitizeNoticeHtml(html);
                expect(sanitizeNoticeHtml(once)).toBe(once);
            }),
            { numRuns: 100 },
        );
    });

    it("strips forbidden tags, event handlers and unsafe href schemes", () => {
        fc.assert(
            fc.property(unsafeFragmentArb, (html) => {
                const clean = sanitizeNoticeHtml(html);
                expect(clean).not.toMatch(/<(?:script|style|iframe|svg|img|object|embed)\b/i);
                expect(clean).not.toMatch(/\son[a-z]+\s*=/i);
                expect(clean).not.toMatch(/href\s*=\s*["']\s*(?:javascript:|data:|vbscript:|\/\/)/i);
            }),
            { numRuns: 100 },
        );
    });

    it("keeps sanitizeNoticeHtml emptiness consistent with noticeTextLength", () => {
        fc.assert(
            fc.property(unsafeFragmentArb, (html) => {
                const clean = sanitizeNoticeHtml(html);
                const textLength = noticeTextLength(clean);
                expect(clean === "" ? textLength === 0 : textLength > 0).toBe(true);
            }),
            { numRuns: 100 },
        );
    });

    it("bounds deeply nested HTML in linear time without overflowing the stack", () => {
        const deep = `${"<ul><li>".repeat(3000)}<p>Safe text</p>${"</li></ul>".repeat(3000)}`;
        const startedAt = performance.now();
        const clean = sanitizeNoticeHtml(deep);
        const elapsedMs = performance.now() - startedAt;

        expect(clean).toContain("Safe text");
        // Nesting depth must be bounded so neither sanitize-html nor downstream parsers see pathological depth
        expect((clean.match(/<ul>/g) ?? []).length).toBeLessThanOrEqual(20);
        expect(elapsedMs).toBeLessThan(500);
    });
});
