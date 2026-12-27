import sanitizeHtml from "sanitize-html";

// The Privacy notice's HTML: the only markup a notice may carry, enforced on every save whatever the client sent (the
// editor already keeps to it). Reads serve the stored, sanitised HTML as is.

const NOTICE_HTML: sanitizeHtml.IOptions = {
    allowedTags: ["h2", "h3", "p", "br", "strong", "em", "ul", "ol", "li", "a"],
    // Bounds DOM nesting depth to prevent pathological deep trees (mitigates domutils/parser DoS)
    nestingLimit: 20,
    // A link keeps only its address (a disallowed scheme leaves none: plain text)
    allowedAttributes: { a: ["href"] },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesAppliedToAttributes: ["href"],
    allowProtocolRelative: false,
    // Script and style contents go with their tags; any other disallowed tag leaves its text
    nonTextTags: ["script", "style", "textarea", "option", "noscript", "title", "head"],
    transformTags: {
        // Older or pasted equivalents become the allowed ones, never dropped with their meaning
        b: "strong",
        i: "em",
        h1: "h2",
        h4: "h3",
        h5: "h3",
        h6: "h3",
    },
};

/** The notice's HTML kept to its allowlist; blank (only markup or spaces) becomes "". */
export function sanitizeNoticeHtml(html: string): string {
    const clean = sanitizeHtml(html, NOTICE_HTML).trim();
    return noticeTextLength(clean) === 0 ? "" : clean;
}

/** How many characters of text the HTML holds, markup aside (entities count as one). */
export function noticeTextLength(html: string): number {
    const text = sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} });
    return text
        .replace(/&(?:#\d+|#x[\da-f]+|\w+);/gi, "x")
        .replace(/\s+/g, " ")
        .trim().length;
}
