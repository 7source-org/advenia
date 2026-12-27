import { forgotPasswordSchema } from "@/lib/auth/schemas";
import { z } from "zod";
import {
    secondFactorOutcome,
    passwordChangeSchema,
    passwordChanged,
    secondFactorSchema,
    registrationOutcome,
    registrationSchema,
    signInOutcome,
    signInSchema,
} from "@/features/password-auth/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const validation = ((key: string) => key) as never;
const json = (schema: z.ZodType) => ({ "application/json": { schema } });
const noStore = {
    "Cache-Control": { schema: { type: "string" as const, example: "private, no-store" } },
};
const error = (description: string) => ({ description, headers: noStore, content: json(ErrorResponseSchema) });
const headers = {
    "Set-Cookie": {
        description: "Apply every cookie and expiration separately to this Instance's cookie jar. Only authenticated grants a session.",
        schema: { type: "string" as const },
    },
    ...noStore,
};
const common = {
    method: "post" as const,
    tags: ["Authentication"],
    security: [],
    request: { headers: z.object({ "expo-origin": z.literal("advenia://").optional(), Cookie: z.string().optional() }) },
};
const transport =
    "Expo sends expo-origin: advenia:// and this Instance's cookies. No API key. Responses are never replayed. Verification links open on the web.";
const failures = {
    400: error("Invalid JSON or input (VALIDATION_ERROR)"),
    429: {
        ...error("Shared rate limit exceeded (TOO_MANY_REQUESTS)"),
        headers: { ...noStore, "Retry-After": { description: "Seconds until retry", schema: { type: "integer" as const } } },
    },
    500: error("Unexpected failure (INTERNAL_ERROR)"),
};

registry.registerPath({
    ...common,
    path: "/api/v1/auth/sign-in",
    summary: "Sign in with e-mail and password",
    description:
        transport +
        " Works with registration closed. verificationRequired resends the verification link. secondFactorRequired returns the pending Better Auth challenge cookie without personal access. Complete it at POST /api/v1/auth/second-factor.",
    request: { ...common.request, body: { required: true, content: json(signInSchema(validation).meta({ id: "PasswordSignIn" })) } },
    responses: {
        ...failures,
        200: { description: "Authenticated or awaiting verification or a second factor", headers, content: json(signInOutcome) },
        401: error("Wrong e-mail or password (INVALID_CREDENTIALS) or invalid API key (UNAUTHORIZED)"),
        403: error("Disabled login (LOGIN_DISABLED) or API key supplied (SESSION_REQUIRED)"),
    },
});

registry.registerPath({
    ...common,
    path: "/api/v1/auth/sign-up",
    summary: "Register with e-mail and password",
    description:
        transport +
        " Checks registration policy at submission. When verification is required, verificationRequired grants no session and does not disclose whether the address already exists.",
    request: {
        ...common.request,
        body: { required: true, content: json(registrationSchema(validation).meta({ id: "PasswordRegistration" })) },
    },
    responses: {
        ...failures,
        201: { description: "Authenticated or awaiting e-mail verification", headers, content: json(registrationOutcome) },
        401: error("Invalid API key (UNAUTHORIZED)"),
        403: error("Registration closed (SIGN_UP_DISABLED) or API key supplied (SESSION_REQUIRED)"),
        409: error("E-mail already in use when verification is optional (EMAIL_TAKEN)"),
    },
});

registry.registerPath({
    ...common,
    path: "/api/v1/auth/second-factor",
    summary: "Complete a password sign-in with TOTP or a single-use backup code",
    description:
        transport +
        " After secondFactorRequired, send the pending two_factor cookie within 10 minutes. Use method totp for an authenticator code or backupCode for an unused backup code. Success clears the challenge and establishes the ordinary session. trustDevice defaults to false. If true, retain the trust_device cookie only for this Instance. Trusted password sign-ins rotate it and renew its 30-day lifetime. After account lockout, wait the full Retry-After interval (15 minutes) and start a new sign-in. Enrollment and backup code management stay on the web.",
    request: { ...common.request, body: { required: true, content: json(secondFactorSchema(validation).meta({ id: "SecondFactor" })) } },
    responses: {
        ...failures,
        200: {
            description: "Authenticated. Apply all session, challenge expiration and optional trust cookies.",
            headers,
            content: json(secondFactorOutcome),
        },
        401: error(
            "Wrong or used code (INVALID_SECOND_FACTOR_CODE). For a missing, expired, invalid, consumed or exhausted challenge (INVALID_SECOND_FACTOR_CHALLENGE), restart password sign-in. Invalid API key (UNAUTHORIZED).",
        ),
        403: error("Disabled login (LOGIN_DISABLED) or API key supplied (SESSION_REQUIRED)"),
    },
});

registry.registerPath({
    ...common,
    path: "/api/v1/auth/request-password-reset",
    summary: "Request a password reset by email",
    description:
        transport +
        " Open the emailed link in a browser on this Instance to set a password, including a first password for a web provider login with registration closed. Completing the reset revokes all sessions. After a lost response, repeating the request can send another email and consumes the same rate limit as the web form.",
    request: {
        ...common.request,
        body: { required: true, content: json(forgotPasswordSchema(validation).meta({ id: "PasswordResetRequest" })) },
    },
    responses: {
        ...failures,
        204: { description: "Request accepted whether or not the address exists", headers: noStore },
        401: error("Invalid API key (UNAUTHORIZED)"),
        403: error("Untrusted origin (UNTRUSTED_APP_ORIGIN) or API key supplied (SESSION_REQUIRED)"),
    },
});

registry.registerPath({
    ...common,
    path: "/api/v1/auth/change-password",
    idempotency: false,
    security: [{ sessionCookie: [] }],
    summary: "Change the current login's password",
    description:
        "Send this Instance's session cookie and expo-origin: advenia:// from Expo. A new password equal to the current one is refused (400). A successful change revokes all previous sessions, including the caller's. Store the replacement cookies before the next request. Responses are never replayed. If the response is lost, sign in again.",
    request: {
        ...common.request,
        body: { required: true, content: json(passwordChangeSchema(validation).meta({ id: "PasswordChange" })) },
    },
    responses: {
        ...failures,
        200: { description: "Authenticated with a replacement session", headers, content: json(passwordChanged) },
        401: error(
            "Invalid current password or no password set (INVALID_CREDENTIALS), missing or revoked session or invalid API key (UNAUTHORIZED)",
        ),
        403: error("Untrusted origin (UNTRUSTED_APP_ORIGIN), disabled login (LOGIN_DISABLED) or API key supplied (SESSION_REQUIRED)"),
    },
});
