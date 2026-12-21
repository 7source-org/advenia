import { expect, it } from "vitest";
import { apiKeyActorFor, createLogin } from "@test/db/factories";
import { sessionActor } from "@/lib/auth";
import { db } from "@/lib/db";
import { listSessions, signOutCurrentSession } from "./service";

it("signs out only the current device, never through an API key", async () => {
    const login = await createLogin();
    const device = async () => {
        const session = await db.session.create({
            data: { id: crypto.randomUUID(), userId: login.id, token: crypto.randomUUID(), expiresAt: new Date(Date.now() + 60000) },
            select: { id: true },
        });
        return sessionActor(login, session.id);
    };
    const a = await device();
    const b = await device();
    await expect(signOutCurrentSession(apiKeyActorFor(login))).rejects.toMatchObject({ code: "SESSION_REQUIRED" });
    expect(await listSessions(b)).toHaveLength(2);
    await signOutCurrentSession(a);
    expect(await listSessions(b)).toMatchObject([{ id: b.sessionId, current: true }]);
});
