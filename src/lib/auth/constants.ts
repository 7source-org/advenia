/** Header that carries an API key in requests from other systems. */
export const API_KEY_HEADER = "x-api-key";

/** Signing in with e-mail and password: always on (Better Auth's `emailAndPassword`, src/lib/auth/index.ts). */
export const EMAIL_AND_PASSWORD_ENABLED = true;

/** Better Auth does not include the remaining account lockout time in its response. */
export const SECOND_FACTOR_LOCKOUT_SECONDS = 15 * 60;

/** Social sign-in providers Advenia supports; each is on when configured (src/lib/auth/social.ts). */
export const SOCIAL_PROVIDERS = ["google", "microsoft", "github"] as const;
export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];
