import { describe, expect, it } from "vitest";
import { createChurchRow, deactivateChurchRow, deactivateLink, instanceAdministrator, linkLogin, regularLogin } from "@/test/db/factories";
import { getAvatar } from "./service";

// Who may see a login's picture. A login without one is "not found" to whoever may see it, and "forbidden" otherwise.

describe("A login's picture", () => {
    it("is seen by its owner, the Instance administrator and whoever shares an active Church with them", async () => {
        const church = await createChurchRow();
        const owner = await regularLogin();
        const fellow = await regularLogin();
        await linkLogin(owner.login, church);
        await linkLogin(fellow.login, church);
        const instance = await instanceAdministrator();

        for (const viewer of [owner, fellow, instance]) {
            await expect(getAvatar(viewer.actor, owner.login.id)).rejects.toMatchObject({ status: 404, code: "AVATAR_NOT_FOUND" });
        }
    });

    it("is not seen by anyone else, nor through an inactive Link or Church", async () => {
        const church = await createChurchRow();
        const owner = await regularLogin();
        await linkLogin(owner.login, church);
        const stranger = await regularLogin();
        const former = await regularLogin();
        await deactivateLink(await linkLogin(former.login, church));
        const inactiveChurch = await createChurchRow();
        const neighbour = await regularLogin();
        await linkLogin(owner.login, inactiveChurch);
        await linkLogin(neighbour.login, inactiveChurch);
        await deactivateChurchRow(inactiveChurch);

        for (const viewer of [stranger, former, neighbour]) {
            await expect(getAvatar(viewer.actor, owner.login.id)).rejects.toMatchObject({ status: 403 });
        }
    });
});
