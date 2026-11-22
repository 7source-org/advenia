import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import { type Actor, auth } from "@/lib/auth";
import { db } from "@/lib/db";
import type { ApiKeySummary, CreateApiKeyInput } from "./schemas";

// API keys let other systems call /api/v1 on behalf of a user. Managing keys is the one feature that is NOT
// exposed through the API: creating/revoking credentials requires an interactive session (a leaked key
// must not be able to mint new keys).

/** Stored scopes (JSON by the plugin) → access level. Keys without scopes (created before scopes existed) can write. */
function accessOf(permissions: string | null): "read" | "write" {
    try {
        const scopes = (JSON.parse(permissions ?? "{}") as { api?: string[] }).api;
        return !scopes || scopes.includes("write") ? "write" : "read";
    } catch {
        return "write";
    }
}

function assertInteractive(actor: Actor) {
    if (actor.via !== "session")
        throw ApiError.forbidden("API keys can only be managed from a signed-in session", "API_KEY_SESSION_REQUIRED");
}

export async function listApiKeys(actor: Actor): Promise<ApiKeySummary[]> {
    const keys = await db.apikey.findMany({
        where: { referenceId: actor.userId },
        select: { id: true, name: true, start: true, permissions: true, createdAt: true, expiresAt: true, lastRequest: true },
        orderBy: { createdAt: "desc" },
    });
    return keys.map(({ lastRequest, permissions, ...key }) => ({ ...key, access: accessOf(permissions), lastUsedAt: lastRequest }));
}

/** Creates a key and returns the full value — the only moment it is available (it is stored hashed). */
export async function createApiKey(actor: Actor, input: CreateApiKeyInput) {
    assertInteractive(actor);
    const created = await auth.api.createApiKey({
        body: {
            name: input.name,
            userId: actor.userId,
            expiresIn: input.expiresInDays === "never" ? null : Number(input.expiresInDays) * 24 * 60 * 60,
            permissions: { api: input.access === "read" ? ["read"] : ["read", "write"] },
        },
    });
    await audit({ action: "api-key.create", userId: actor.userId, entity: "apiKey", entityId: created.id });
    return { id: created.id, key: created.key };
}

export async function revokeApiKey(actor: Actor, id: string) {
    assertInteractive(actor);
    const { count } = await db.apikey.deleteMany({ where: { id, referenceId: actor.userId } });
    if (!count) throw ApiError.notFound("API key not found", "API_KEY_NOT_FOUND");
    await audit({ action: "api-key.revoke", userId: actor.userId, entity: "apiKey", entityId: id });
}
