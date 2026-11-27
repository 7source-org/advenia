import { describe, expect, it } from "vitest";
import { deleteAccount } from "@/features/account/service";
import { createChurch } from "@/features/churches/service";
import { inviteUser } from "@/features/users/service";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { createChurchRow, instanceAdministrator, linkLogin, regularLogin } from "@/test/db/factories";
import { effectiveIdentities, effectiveIdentity, getMyPerson, pageOfPersonsWithLogin, personIdOfLogin } from "./service";

/** Logins that have no Person: the rule "every login has exactly one Person" (ADR 0005) says there are none. */
async function loginsWithoutPerson() {
    const persons = await db.person.findMany({ where: { userId: { not: null } }, select: { userId: true } });
    return db.user.findMany({ where: { id: { notIn: persons.map(({ userId }) => userId!) } }, select: { email: true } });
}

describe("every login has one Person", () => {
    it("is created with the login whichever path creates it", async () => {
        const { actor } = await instanceAdministrator();
        // The Instance-level invitation
        const invited = await inviteUser(actor, { name: "Elisa", email: "elisa@example.com", role: "user" });
        // A Church's first administrator with no login yet
        await createChurch(actor, {
            name: "IASD Central",
            slug: "iasd-central",
            country: "BR",
            timeZone: "America/Sao_Paulo",
            defaultLanguage: "pt-BR",
            administratorEmail: "fabio@example.com",
            administratorName: "Fábio",
            defaultMinistries: [],
        });
        // Created through Better Auth directly (the seed's admin, the admin plugin)
        await auth.api.createUser({ body: { name: "Gabi", email: "gabi@example.com", password: "a-long-password", role: "user" } });

        expect(await loginsWithoutPerson()).toEqual([]);
        expect(await db.person.count({ where: { userId: invited.id } })).toBe(1);
    });

    it("knows the login's Person, and treats a login without one as a bug", async () => {
        const { login } = await regularLogin();
        await expect(personIdOfLogin(login.id)).resolves.toBe(login.personId);
        await expect(personIdOfLogin("no-such-login")).rejects.toThrow(/has no Person/);
    });

    it("refuses identity columns on a login's Person, and a Person without login nor name", async () => {
        const { login } = await regularLogin();
        await expect(db.person.update({ where: { id: login.personId }, data: { name: "Copy" } })).rejects.toThrow();
        await expect(db.person.update({ where: { id: login.personId }, data: { email: "copy@example.com" } })).rejects.toThrow();
        await expect(db.person.create({ data: { phone: "+5511999990000" } })).rejects.toThrow();
        // Phone and birth date always live on the Person
        await expect(
            db.person.update({ where: { id: login.personId }, data: { phone: "+5511999990000", birthDate: new Date("1990-05-17") } }),
        ).resolves.toBeTruthy();
    });

    it("goes with the login when the account is deleted, with its Links", async () => {
        const church = await createChurchRow();
        const { login, actor } = await regularLogin();
        await linkLogin(login, church);

        await deleteAccount(actor, { confirmEmail: login.email });

        expect(await db.person.count({ where: { id: login.personId } })).toBe(0);
        expect(await db.link.count({ where: { churchId: church.id } })).toBe(0);
    });
});

describe("effective identity", () => {
    it("reads a login's Person from the login, and phone and birth date from the Person", async () => {
        const { login } = await regularLogin({ name: "Ana Souza", email: "ana@example.com" });
        await db.user.update({
            where: { id: login.id },
            data: { image: "/api/v1/users/x/avatar", locale: "es-419", timeZone: "Africa/Nairobi" },
        });
        await db.person.update({ where: { id: login.personId }, data: { phone: "+5511999990000", birthDate: new Date("1990-05-17") } });

        expect(await effectiveIdentity(login.personId)).toEqual({
            personId: login.personId,
            userId: login.id,
            name: "Ana Souza",
            email: "ana@example.com",
            photo: "/api/v1/users/x/avatar",
            language: "es-419",
            timeZone: "Africa/Nairobi",
            phone: "+5511999990000",
            birthDate: new Date("1990-05-17"),
        });
    });

    it("reads a Person without a login from its own columns, with no time zone and the Church's language when null", async () => {
        const child = await db.person.create({ data: { name: "Davi", phone: "+5511988887777" } });
        const guest = await db.person.create({ data: { name: "Grace", email: "grace@example.com", language: "en" } });

        const identities = await effectiveIdentities([child.id, guest.id, "unknown"]);

        expect(identities.get(child.id)).toMatchObject({
            userId: null,
            name: "Davi",
            email: null,
            photo: null,
            language: null,
            timeZone: null,
            phone: "+5511988887777",
        });
        expect(identities.get(guest.id)).toMatchObject({ name: "Grace", email: "grace@example.com", language: "en" });
        expect(identities.has("unknown")).toBe(false);
    });

    it("pages Persons with a login by name, never matching the e-mail", async () => {
        const [bruno, ana, carla] = [
            await regularLogin({ name: "Bruno Lima", email: "zeta@example.com" }),
            await regularLogin({ name: "Ana Souza" }),
            await regularLogin({ name: "Carla Dias" }),
        ];
        const withoutLogin = await db.person.create({ data: { name: "Alice", phone: "+5511977776666" } });
        const ids = [bruno.login.personId, ana.login.personId, withoutLogin.id];

        const page = await pageOfPersonsWithLogin(ids, { page: 1, pageSize: 1 });
        expect(page.data.map(({ name }) => name)).toEqual(["Ana Souza"]);
        expect(page.pagination.total).toBe(2);
        expect((await pageOfPersonsWithLogin(ids, { page: 1, pageSize: 20, search: "zeta" })).data).toEqual([]);
        expect((await pageOfPersonsWithLogin(ids, { page: 1, pageSize: 20, search: "LIMA" })).data.map(({ personId }) => personId)).toEqual(
            [bruno.login.personId],
        );
        // Only the Persons asked for
        expect((await pageOfPersonsWithLogin(ids, { page: 1, pageSize: 20, search: carla.login.name })).data).toEqual([]);
    });
});

describe("getMyPerson", () => {
    it("gives the caller's Person id, phone and birth date as a calendar date", async () => {
        const { login, actor } = await regularLogin();
        expect(await getMyPerson(actor)).toEqual({ personId: login.personId, phone: null, birthDate: null });

        await db.person.update({ where: { id: login.personId }, data: { phone: "+254712345678", birthDate: new Date("2001-12-31") } });
        expect(await getMyPerson(actor)).toEqual({ personId: login.personId, phone: "+254712345678", birthDate: "2001-12-31" });
    });
});
