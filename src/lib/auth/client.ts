import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/**
 * A request that never gets an answer comes back as an `error`, as any refusal: by default the call throws. The client passes
 * the option on to Better Fetch, but its own type leaves it out.
 */
const lostRequestsAsErrors: object = { catchAllError: true };

// No baseURL: uses the page's own origin (monolith).
// Sign-in of users with two-factor authentication answers `twoFactorRedirect`: the sign-in form sends them to
// /two-factor (see sign-in-form.tsx) instead of a global redirect here, to keep the callbackUrl.
export const authClient = createAuthClient({
    plugins: [twoFactorClient()],
    fetchOptions: lostRequestsAsErrors,
});

/** Whether an `error` of the client means that the request got no answer: the text is then `Errors.noConnection`. */
export const isLostRequest = (error: { statusText?: string }) => error.statusText === "Fetch Error";

export const { signIn, signUp, signOut, useSession } = authClient;
