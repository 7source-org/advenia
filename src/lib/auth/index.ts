import { apiKey } from "@better-auth/api-key";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { verifyJWT } from "better-auth/crypto";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { admin, twoFactor } from "better-auth/plugins";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import { API_KEY_HEADER, EMAIL_AND_PASSWORD_ENABLED, SECOND_FACTOR_LOCKOUT_SECONDS } from "@/lib/auth/constants";
import { API_SCOPES, type ApiScope, type Role, toRole } from "@/lib/auth/permissions";
import { socialProviders } from "@/lib/auth/social";
import { db } from "@/lib/db";
import { queueEmail, recipientLocale } from "@/lib/email";
import { env } from "@/lib/env";

export { API_KEY_HEADER };

const bootstrapAdmins = new Set(env.AUTH_ADMIN_EMAILS);

/**
 * The global role of a new login: `AUTH_ADMIN_EMAILS` become admins (bootstraps the first admin of a new installation).
 * Paths that create logins without Better Auth's hooks (accepting an Invitation) apply it too.
 */
export const initialRole = (email: string, requested?: string | null) =>
    bootstrapAdmins.has(email.toLowerCase()) ? "admin" : (requested ?? "user");

/** The Person rules of identity changes. Imported lazily: the persons feature itself depends on this module. */
const persons = () => import("@/features/persons/service");

/** A login's e-mail changing to `email`. */
type EmailChange = { userId: string; email: string };

/**
 * The e-mail change a verification link completes: its last step (`change-email-verification`), sent to the new
 * address after the old one confirmed. Null for any other link (or an invalid one, which Better Auth refuses).
 */
async function emailChangeOf(token: unknown): Promise<EmailChange | null> {
    if (typeof token !== "string") return null;
    const payload = await verifyJWT<{ requestType?: string; userId?: string; updateTo?: string }>(token, env.BETTER_AUTH_SECRET);
    return payload?.requestType === "change-email-verification" && payload.userId && payload.updateTo
        ? { userId: payload.userId, email: payload.updateTo }
        : null;
}

/** The e-mail change a Better Auth request completes: only `/verify-email` with an e-mail change's last link. */
const emailChangeVerifiedBy = (ctx: { path?: string; query?: Record<string, unknown> } | null | undefined) =>
    ctx?.path === "/verify-email" ? emailChangeOf(ctx.query?.token) : null;

/**
 * The link that confirms a new account goes back to the sign-in page, which takes whoever it signs in home and explains one
 * that expired: Better Auth's own default is Home, which says nothing to someone signed out. Links that name a page keep it.
 */
function backToSignIn(link: string) {
    const url = new URL(link);
    if (url.searchParams.get("callbackURL") === "/") url.searchParams.set("callbackURL", "/sign-in");
    return url.toString();
}

const adminPlugin = admin({ defaultRole: "user", adminRoles: ["admin"] });

/**
 * The admin plugin gives roles, deactivation and `auth.api.createUser`, but none of its endpoints over HTTP: they would
 * change roles, set passwords and impersonate people without our services' authorization, protections and audit.
 */
const ADMIN_PATHS = Object.values(adminPlugin.endpoints).map(({ path }) => path);

const nativeOrigin = "advenia://";

export const auth = betterAuth({
    trustedOrigins: [nativeOrigin],
    appName: env.NEXT_PUBLIC_APP_NAME,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: prismaAdapter(db, { provider: "postgresql" }),
    emailAndPassword: {
        enabled: EMAIL_AND_PASSWORD_ENABLED,
        minPasswordLength: 8,
        // Closed sign-up: users only join through an admin invite (Users screen / POST /api/v1/users)
        disableSignUp: !env.AUTH_SIGN_UP_ENABLED,
        requireEmailVerification: env.AUTH_REQUIRE_EMAIL_VERIFICATION,
        revokeSessionsOnPasswordReset: true,
        sendResetPassword: async ({ user, url }) => {
            await queueEmail({
                template: "reset-password",
                to: user.email,
                locale: recipientLocale(user as { locale?: string | null }),
                props: { name: user.name, url },
            });
        },
    },
    emailVerification: {
        sendOnSignUp: env.AUTH_REQUIRE_EMAIL_VERIFICATION,
        // Signing in with an unconfirmed e-mail re-sends the link
        sendOnSignIn: env.AUTH_REQUIRE_EMAIL_VERIFICATION,
        autoSignInAfterVerification: true,
        sendVerificationEmail: async ({ user, url, token }) => {
            // The last step of an e-mail change reaches the new address: it isn't a new account's
            const change = await emailChangeOf(token);
            await queueEmail({
                template: change ? "change-email-verify" : "verify-email",
                to: user.email,
                locale: recipientLocale(user as { locale?: string | null }),
                props: { name: user.name, url: change ? url : backToSignIn(url) },
            });
        },
    },
    user: {
        additionalFields: {
            // Display preferences; null = follow the defaults (src/i18n/resolve.ts). Only changed through
            // src/features/preferences (input: false keeps them out of the generic sign-up/update endpoints).
            locale: { type: "string", required: false, input: false },
            timeZone: { type: "string", required: false, input: false },
        },
        // Changing the e-mail: the old address confirms, then the new one verifies. Started only by the persons service
        // (`POST /api/v1/me/email`), which first refuses an address of another Person of the person's Churches
        changeEmail: {
            enabled: true,
            updateEmailWithoutVerification: false,
            sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
                await queueEmail({
                    template: "change-email-confirm",
                    to: user.email,
                    locale: recipientLocale(user as { locale?: string | null }),
                    props: { name: user.name, newEmail, url },
                });
            },
        },
    },
    // Every identity change goes through our services (name and phone: the profile; e-mail: its change request)
    disabledPaths: ["/update-user", "/change-email", ...ADMIN_PATHS],
    hooks: {
        // A new password equal to the current one is refused, as in the form and in /api/v1. It compares what was sent, so
        // it says nothing about the account's password.
        // The new address is checked again when verified: a Person of the person's Churches may have been registered
        // with it meanwhile. The link then lands where it would, with the error, and the e-mail stays
        before: createAuthMiddleware(async (ctx) => {
            if (ctx.path === "/change-password" && ctx.body?.newPassword && ctx.body.newPassword === ctx.body.currentPassword) {
                throw new APIError("BAD_REQUEST", {
                    code: "PASSWORD_REUSED",
                    message: "The new password must differ from the current one",
                });
            }
            const change = await emailChangeVerifiedBy(ctx);
            if (!change) return;
            try {
                await (await persons()).assertEmailChangeAllowed(change.userId, change.email);
            } catch (error) {
                if (!(error instanceof ApiError)) throw error;
                // Never the request's `callbackURL`: Better Auth checks it only after this hook
                throw ctx.redirect(`/settings?error=${error.code}`);
            }
        }),
        // An expired session clears its cookie. In a Server Action, writing any cookie makes Next.js render the page again,
        // which redirects to sign in and loses what was typed: the answer alone goes back, and the cookie goes later
        after: createAuthMiddleware(async (ctx) => {
            if (ctx.path === "/get-session" && !ctx.context.returned && ctx.headers?.has("next-action")) {
                ctx.context.responseHeaders?.delete("set-cookie");
            }
        }),
    },
    // Built-in rate limit of the auth routes. Stored in the database so it holds across replicas (Kubernetes).
    // On in every environment (Better Auth's default is production only); RATE_LIMIT_ENABLED=false only for tests.
    rateLimit: {
        enabled: env.RATE_LIMIT_ENABLED,
        storage: "database",
        customRules: {
            "/sign-in/email": { window: 60, max: 5 },
            "/sign-up/email": { window: 60, max: 3 },
            "/request-password-reset": { window: 60, max: 3 },
        },
    },
    // `next dev` only: no Origin/Fetch Metadata check, so signing in works from any address (a remote proxy such as
    // code-server's port domains, a tunnel) without listing it. Production keeps the full CSRF protection.
    advanced: { disableCSRFCheck: env.NODE_ENV === "development" },
    socialProviders,
    // A social sign-in with the e-mail of an existing account joins it (the providers verify e-mails).
    // In production, only auto-link when open sign-up requires e-mail verification or sign-up is invite-only,
    // preventing pre-account takeover via unverified password registrations.
    account: {
        accountLinking: {
            enabled: env.NODE_ENV !== "production" || env.AUTH_REQUIRE_EMAIL_VERIFICATION || !env.AUTH_SIGN_UP_ENABLED,
            trustedProviders: ["google", "microsoft", "github"],
        },
    },
    databaseHooks: {
        user: {
            create: {
                before: async (user) => ({
                    data: { ...user, role: initialRole(user.email, typeof user.role === "string" ? user.role : null) },
                }),
                after: async (user) => {
                    // Every login has exactly one Person (ADR 0005), whichever path created it
                    await (await persons()).createLoginPerson(user.id);
                    await audit({ action: "user.create", userId: user.id, entity: "user", entityId: user.id });
                },
            },
            update: {
                // A verified e-mail change: audited, and every Church of the person's told
                after: async (user, ctx) => {
                    const change = await emailChangeVerifiedBy(ctx);
                    if (change?.userId === user.id && user.email === change.email) await (await persons()).recordEmailChange(user.id);
                },
            },
        },
        session: {
            create: {
                after: async (session) => audit({ action: "user.sign-in", userId: session.userId }),
            },
        },
    },
    plugins: [
        // Roles (user/admin) and account deactivation (ban). Permissions live in src/lib/auth/permissions.ts.
        adminPlugin,
        // Keys for system-to-system integrations (header `x-api-key`), validated by apiHandler.
        // Rate limiting is done per key by our own limiter (src/lib/rate-limit), not by the plugin.
        apiKey({
            apiKeyHeaders: API_KEY_HEADER,
            defaultPrefix: "sk_",
            rateLimit: { enabled: false },
        }),
        // Optional two-factor authentication (TOTP apps + backup codes), enabled by each user in Settings.
        // Sign-in answers `twoFactorRedirect` and the /two-factor page completes it.
        twoFactor({ issuer: env.NEXT_PUBLIC_APP_NAME, accountLockout: { durationSeconds: SECOND_FACTOR_LOCKOUT_SECONDS } }),
        // nextCookies must be the last plugin: lets server actions set the session cookies
        nextCookies(),
    ],
});

export type Session = typeof auth.$Infer.Session;

/** Current session. Memoized per request: layouts, pages and the i18n config share one lookup. */
export const getSession = cache(async () => auth.api.getSession({ headers: await headers() }));

/** For server components/actions of protected areas: redirects to sign-in when there is no session. */
export async function requireSession() {
    const session = await getSession();
    if (!session) redirect("/sign-in");
    return session;
}

/**
 * Who is performing an operation. Feature services (src/features) receive an Actor instead of a session,
 * so the same business rule serves the UI (session) and the API (session or API key).
 */
export type Actor = {
    userId: string;
    role: Role;
    via: "session" | "apiKey" | "whatsapp";
    whatsapp?: { connection: string; phone: string };
    apiKeyId?: string;
    /** Session of the request (via "session") — e.g. to tell the current session apart in the sessions list */
    sessionId?: string;
    /** What the credential may do: sessions have every scope, API keys the ones chosen at creation */
    scopes: readonly ApiScope[];
};

/** Actor of a signed-in user (session). */
export const sessionActor = (user: { id: string; role?: string | null }, sessionId?: string): Actor => ({
    userId: user.id,
    role: toRole(user.role),
    via: "session",
    sessionId,
    scopes: API_SCOPES,
});

/** Actor of the signed-in user, for server components and Server Actions (redirects to sign-in without session). */
export async function requireActor(): Promise<Actor> {
    const { user, session } = await requireSession();
    return sessionActor(user, session.id);
}

/**
 * Actor of an API request: the `x-api-key` header (other systems) or the session cookie (browser).
 * An invalid/expired/revoked key — or a key of a deactivated user — returns null; it never falls back to the cookie.
 */
export async function getRequestActor(request: Request): Promise<Actor | null> {
    const key = request.headers.get(API_KEY_HEADER);
    if (key !== null) {
        const result = await auth.api.verifyApiKey({ body: { key } });
        if (!result.valid || !result.key) return null;

        const owner = await db.user.findUnique({ where: { id: result.key.referenceId }, select: { role: true, banned: true } });
        if (!owner || owner.banned) return null;

        const scopes = (result.key.permissions?.api ?? API_SCOPES).filter((scope): scope is ApiScope =>
            (API_SCOPES as readonly string[]).includes(scope),
        );
        return { userId: result.key.referenceId, role: toRole(owner.role), via: "apiKey", apiKeyId: result.key.id, scopes };
    }
    checkAppOrigin(request.headers);
    const session = await getSession();
    return session ? sessionActor(session.user, session.session.id) : null;
}

/** Expo supplies its scheme separately. Never let it override a browser Origin. */
export function checkAppOrigin(headers: Headers) {
    const expo = headers.get("expo-origin");
    const origin = headers.get("origin");
    if (expo !== null && (expo !== nativeOrigin || (origin !== null && origin !== new URL(env.BETTER_AUTH_URL).origin))) {
        throw ApiError.forbidden("Untrusted app origin", "UNTRUSTED_APP_ORIGIN");
    }
    return expo;
}
