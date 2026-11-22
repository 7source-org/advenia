import { env } from "@/lib/env";

// Social sign-in (OAuth). A provider is on when its client id and secret are set; each app registers its own OAuth
// application and callback URL: `${BETTER_AUTH_URL}/api/auth/callback/<provider>`.

export const SOCIAL_PROVIDERS = ["google", "microsoft", "github"] as const;
export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];

// With sign-up closed (invite-only), social sign-in only works for existing accounts
const common = { disableImplicitSignUp: !env.AUTH_SIGN_UP_ENABLED };

/** `socialProviders` option of Better Auth, with only the configured providers. */
export const socialProviders = {
    ...(env.AUTH_GOOGLE_CLIENT_ID &&
        env.AUTH_GOOGLE_CLIENT_SECRET && {
            google: { clientId: env.AUTH_GOOGLE_CLIENT_ID, clientSecret: env.AUTH_GOOGLE_CLIENT_SECRET, ...common },
        }),
    ...(env.AUTH_MICROSOFT_CLIENT_ID &&
        env.AUTH_MICROSOFT_CLIENT_SECRET && {
            microsoft: {
                clientId: env.AUTH_MICROSOFT_CLIENT_ID,
                clientSecret: env.AUTH_MICROSOFT_CLIENT_SECRET,
                tenantId: env.AUTH_MICROSOFT_TENANT_ID,
                ...common,
            },
        }),
    ...(env.AUTH_GITHUB_CLIENT_ID &&
        env.AUTH_GITHUB_CLIENT_SECRET && {
            github: { clientId: env.AUTH_GITHUB_CLIENT_ID, clientSecret: env.AUTH_GITHUB_CLIENT_SECRET, ...common },
        }),
};

/** Providers to show on the sign-in page. */
export const enabledSocialProviders = SOCIAL_PROVIDERS.filter((provider) => provider in socialProviders);
