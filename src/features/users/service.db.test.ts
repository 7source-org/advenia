import { queuedEmails } from "@test/db/emails";
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createChurchRow, createLogin, instanceAdministrator, linkLogin, regularLogin } from "@test/db/factories";
import { listUsersQuery } from "./schemas";
import { getUser, inviteUser, listUsers, updateUser } from "./service";

// Service tests of the users feature: they also prove the service test harness (tests/db).

const firstPage = listUsersQuery.parse({});

describe("listUsers", () => {
    it("lists every login to an Instance administrator, filtered by search", async () => {
        const { actor } = await instanceAdministrator({ name: "Ana Admin" });
        await createLogin({ name: "Bruno Silva" });
        await createLogin({ name: "Carla Souza" });

        const all = await listUsers(actor, firstPage);
        expect(all.data.map((user) => user.name)).toEqual(["Ana Admin", "Bruno Silva", "Carla Souza"]);
        expect(all.pagination.total).toBe(3);

        const found = await listUsers(actor, { ...firstPage, search: "souza" });
        expect(found.data.map((user) => user.name)).toEqual(["Carla Souza"]);
    });

    it("is forbidden to a regular login", async () => {
        const { actor } = await regularLogin();
        await expect(listUsers(actor, firstPage)).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    });
});

describe("getUser", () => {
    it("lets a regular login read only themselves", async () => {
        const { login, actor } = await regularLogin({ name: "Davi" });
        const other = await createLogin();

        await expect(getUser(actor, login.id)).resolves.toMatchObject({ name: "Davi", role: "user", active: true });
        await expect(getUser(actor, other.id)).rejects.toMatchObject({ status: 403 });
    });

    it("reports an unknown login as not found", async () => {
        const { actor } = await instanceAdministrator();
        await expect(getUser(actor, "missing")).rejects.toMatchObject({ status: 404, code: "USER_NOT_FOUND" });
    });
});

describe("inviteUser", () => {
    it("creates the login and queues the invitation e-mail", async () => {
        const { actor } = await instanceAdministrator({ name: "Ana Admin" });

        const user = await inviteUser(actor, { name: "Elisa", email: "Elisa@Example.com", role: "user", locale: "pt-BR" });

        expect(user).toMatchObject({ name: "Elisa", email: "elisa@example.com", role: "user", active: true });
        const emails = await queuedEmails();
        expect(emails).toHaveLength(1);
        expect(emails[0]).toMatchObject({ template: "invite", to: "elisa@example.com", locale: "pt-BR" });
        expect(emails[0]?.props).toMatchObject({ name: "Elisa", inviter: "Ana Admin" });
    });

    it("refuses an e-mail that already has a login", async () => {
        const { actor } = await instanceAdministrator();
        await createLogin({ email: "taken@example.com" });

        await expect(inviteUser(actor, { name: "Fábio", email: "TAKEN@example.com", role: "user" })).rejects.toMatchObject({
            status: 409,
            code: "EMAIL_TAKEN",
        });
        expect(await queuedEmails()).toEqual([]);
    });
});

describe("updateUser", () => {
    it("never demotes or deactivates the last active admin", async () => {
        const { actor } = await instanceAdministrator();
        const other = await createLogin({ role: "admin" });
        const demoted = await updateUser(actor, other.id, { role: "user" });
        expect(demoted.role).toBe("user");

        // The acting admin is now the only one; a second admin may not take them down either
        const { login: second, actor: secondActor } = await instanceAdministrator();
        await updateUser(actor, second.id, { active: false });
        await expect(updateUser(secondActor, actor.userId, { role: "user" })).rejects.toMatchObject({ status: 409, code: "LAST_ADMIN" });
    });

    it("keeps one active admin when two demote each other at the same time", async () => {
        // Several pairs, so the test doesn't depend on one lucky interleaving
        for (let round = 0; round < 5; round += 1) {
            await db.user.updateMany({ data: { role: "user" } });
            const [first, second] = [await instanceAdministrator(), await instanceAdministrator()];
            const results = await Promise.allSettled([
                updateUser(first.actor, second.login.id, { role: "user" }),
                updateUser(second.actor, first.login.id, { active: false }),
            ]);

            expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
            expect(await db.user.count({ where: { role: "admin", banned: false } })).toBe(1);
        }
    });

    it("is audited with the names of the fields that changed, never their values", async () => {
        const { actor } = await instanceAdministrator();
        const other = await createLogin();

        await updateUser(actor, other.id, { role: "admin", active: true });
        await updateUser(actor, other.id, { active: false });

        const entries = await db.auditLog.findMany({
            where: { action: "user.update", entityId: other.id },
            select: { metadata: true },
            orderBy: { createdAt: "asc" },
        });
        // Already active: only the role changed
        expect(entries.map(({ metadata }) => metadata)).toEqual([{ fields: ["role"] }, { fields: ["active"] }]);
    });

    it("refuses to change one's own account", async () => {
        const { actor } = await instanceAdministrator();
        await expect(updateUser(actor, actor.userId, { active: false })).rejects.toMatchObject({ code: "SELF_CHANGE_NOT_ALLOWED" });
    });
});

describe("instance level only", () => {
    it("refuses a Church administrator every instance-level act: Churches are run from their own logins", async () => {
        const church = await createChurchRow();
        const { login, actor } = await regularLogin();
        await linkLogin(login, church, { churchAdministrator: true });
        const other = await createLogin();

        await expect(listUsers(actor, firstPage)).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
        await expect(getUser(actor, other.id)).rejects.toMatchObject({ status: 403 });
        await expect(inviteUser(actor, { name: "Fábio", email: "fabio@example.com", role: "user" })).rejects.toMatchObject({ status: 403 });
        await expect(updateUser(actor, other.id, { role: "admin" })).rejects.toMatchObject({ status: 403 });
        await expect(updateUser(actor, other.id, { active: false })).rejects.toMatchObject({ status: 403 });
        expect(await queuedEmails()).toEqual([]);
    });
});
