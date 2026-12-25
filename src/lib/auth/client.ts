import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/** After a limit, how many seconds to wait. The server says it in a header only, which an `error` leaves out: it goes in the body. */
async function fetchWithRetryAfter(input: RequestInfo | URL, init?: RequestInit) {
    const response = await fetch(input, init);
    const retryAfter = response.status === 429 && Number(response.headers.get("x-retry-after"));
    if (!retryAfter) return response;
    const body = (await response.json().catch(() => null)) as object | null;
    return new Response(JSON.stringify({ ...body, retryAfter }), response);
}

/**
 * A request that never gets an answer comes back as an `error`, as any refusal: by default the call throws. The client passes
 * the options on to Better Fetch, but its own type leaves them out.
 */
const fetchOptions: object = { catchAllError: true, customFetchImpl: fetchWithRetryAfter };

// No baseURL: uses the page's own origin (monolith).
// Sign-in of users with two-factor authentication answers `twoFactorRedirect`: the sign-in form sends them to
// /two-factor (see sign-in-form.tsx) instead of a global redirect here, to keep the callbackUrl.
export const authClient = createAuthClient({
    plugins: [twoFactorClient()],
    fetchOptions,
});

export const { signIn, signUp, signOut, useSession } = authClient;
