// Church slugs: the first segment of every Church-scoped UI path (`/<slug>/...`, ADR 0001).

export const SLUG_MIN_LENGTH = 3;
export const SLUG_MAX_LENGTH = 63;

/** Lowercase letters and digits in hyphen-separated words, 3–63 characters. */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Top-level paths of the app (and a few kept for later), which a Church slug would shadow. The architecture test
 * checks every top-level route segment is listed here: add new top-level pages to it.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
    "api",
    "api-docs",
    "api-keys",
    "audit-log",
    "churches",
    "forgot-password",
    "history",
    "invitation",
    "notifications",
    "consent",
    "consent-management",
    "reset-password",
    "respond",
    "settings",
    "sign-in",
    "sign-out",
    "sign-up",
    "stop-reminders",
    "two-factor",
    "users",
    "webhooks",
    "whatsapp-opt-out",
    "whatsapp-action",
    // Not pages (yet), but names a Church must not take
    "admin",
    "help",
    "new",
    "static",
]);

export const isValidSlug = (slug: string) => slug.length >= SLUG_MIN_LENGTH && slug.length <= SLUG_MAX_LENGTH && SLUG_PATTERN.test(slug);

export const isReservedSlug = (slug: string) => RESERVED_SLUGS.has(slug);

/** The Church of a UI path (`/<slug>/...`), or null when the path is one of the app's own or can't be a slug. */
export function churchSlugOfPath(pathname: string): string | null {
    const segment = pathname.split("/")[1] ?? "";
    return isValidSlug(segment) && !isReservedSlug(segment) ? segment : null;
}

/** Slug suggested from a Church's name: accents stripped, words joined by hyphens, cut at 63 characters. */
export function suggestSlug(name: string): string {
    return name
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .slice(0, SLUG_MAX_LENGTH + 1)
        .replace(/^-+|-+$/g, "")
        .slice(0, SLUG_MAX_LENGTH)
        .replace(/-+$/, "");
}
