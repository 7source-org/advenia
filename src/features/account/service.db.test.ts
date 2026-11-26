import { describe, expect, it } from "vitest";
import { createChurchRow, linkLogin, regularLogin } from "@/test/db/factories";
import { exportAccountData } from "./service";

describe("exportAccountData", () => {
    it("lists every Church the person belongs to, with their role and whether the Link is active", async () => {
        const [central, norte, stranger] = [
            await createChurchRow({ name: "IASD Central" }),
            await createChurchRow({ name: "IASD Norte" }),
            await createChurchRow({ name: "IASD Sul" }),
        ];
        const { login, actor } = await regularLogin();
        await linkLogin(login, central, { churchAdministrator: true });
        await linkLogin(login, norte, { active: false });
        const { login: other } = await regularLogin();
        await linkLogin(other, stranger);

        const data = await exportAccountData(actor);

        expect(data.links).toEqual([
            {
                churchId: central.id,
                churchName: "IASD Central",
                churchAdministrator: true,
                active: true,
                linkedAt: expect.any(Date),
                ledMinistries: [],
            },
            {
                churchId: norte.id,
                churchName: "IASD Norte",
                churchAdministrator: false,
                active: false,
                linkedAt: expect.any(Date),
                ledMinistries: [],
            },
        ]);
    });

    it("has no Links for a person linked to no Church", async () => {
        const { actor } = await regularLogin();
        expect((await exportAccountData(actor)).links).toEqual([]);
    });
});
