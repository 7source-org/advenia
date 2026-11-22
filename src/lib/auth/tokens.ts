import { randomBytes } from "node:crypto";
import { env } from "@/lib/env";
import { auth } from ".";

/**
 * Link for a user to choose their password (invites). Uses Better Auth's password-reset token format, so the
 * /reset-password page and `resetPassword` handle it — and the credential account is created on first use.
 */
export async function createPasswordSetupLink(userId: string, expiresInDays = 7) {
    const token = randomBytes(24).toString("base64url");
    const context = await auth.$context;
    await context.internalAdapter.createVerificationValue({
        identifier: `reset-password:${token}`,
        value: userId,
        expiresAt: new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000),
    });
    return `${env.NEXT_PUBLIC_APP_URL}/reset-password?token=${encodeURIComponent(token)}&invite=1`;
}
