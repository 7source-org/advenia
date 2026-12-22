import { expect, it } from "vitest";
import { apiKeyActorFor, createLogin, signedInDevice } from "@test/db/factories";
import { listSessions, signOutCurrentSession } from "./service";

it("signs out only the current device, never through an API key", async () => {
    const login = await createLogin();
    const currentDevice = await signedInDevice(login);
    const otherDevice = await signedInDevice(login);
    await expect(signOutCurrentSession(apiKeyActorFor(login))).rejects.toMatchObject({ status: 403, code: "SESSION_REQUIRED" });
    expect(await listSessions(otherDevice)).toHaveLength(2);
    await signOutCurrentSession(currentDevice);
    expect(await listSessions(otherDevice)).toMatchObject([{ id: otherDevice.sessionId, current: true }]);
});
