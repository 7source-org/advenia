import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

// No baseURL: uses the page's own origin (monolith).
// Sign-in of users with two-factor authentication answers `twoFactorRedirect`: the sign-in form sends them to
// /two-factor (see sign-in-form.tsx) instead of a global redirect here, to keep the callbackUrl.
export const authClient = createAuthClient({ plugins: [twoFactorClient()] });

export const { signIn, signUp, signOut, useSession } = authClient;
