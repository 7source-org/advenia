/**
 * The `callbackUrl` of sign-in flows, only when it is a path of this app — never another site (open redirect).
 * Safe to import in client components.
 */
export function safeCallbackUrl(value: string | null | undefined, fallback = "/") {
    return value?.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") ? value : fallback;
}
