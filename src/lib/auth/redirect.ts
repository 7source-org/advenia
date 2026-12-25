/** Only to resolve paths against: any origin does, since nothing is ever sent to it. */
const HERE = "http://app.invalid";

/**
 * The `callbackUrl` of sign-in flows, only when it is a path of this app — never another site (open redirect).
 * It is read as a browser would: tabs and line breaks dropped, `\` as `/` and dot segments resolved, so
 * what is checked is what opens. A list (the parameter sent twice) is no destination.
 * Safe to import in client components.
 */
export function safeCallbackUrl(value: string | string[] | null | undefined, fallback = "/") {
    if (typeof value !== "string" || !value.startsWith("/") || !URL.canParse(value, HERE)) return fallback;
    const { origin, pathname, search, hash } = new URL(value, HERE);
    return origin === HERE && !pathname.startsWith("//") ? pathname + search + hash : fallback;
}

/** The address of an access page that ends at `callbackUrl`, itself already checked by `safeCallbackUrl`; Home is left out. */
export function withCallbackUrl(page: string, callbackUrl: string, more: Record<string, string> = {}) {
    const query = new URLSearchParams(callbackUrl === "/" ? more : { callbackUrl, ...more }).toString();
    return query ? `${page}?${query}` : page;
}
