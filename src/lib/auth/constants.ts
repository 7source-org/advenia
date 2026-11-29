/** Header that carries an API key in requests from other systems. */
export const API_KEY_HEADER = "x-api-key";

/** Social sign-in providers Advenia supports; each is on when configured (src/lib/auth/social.ts). */
export const SOCIAL_PROVIDERS = ["google", "microsoft", "github"] as const;
export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];
