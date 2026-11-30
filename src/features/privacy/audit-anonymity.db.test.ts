import { describe, expect, it, vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { cancelInvitation, registerPerson, sendInvitation, updateMyProfile, updatePerson } from "@/features/persons/service";
import { updateUser } from "@/features/users/service";
import { db } from "@/lib/db";
import { createChurchRow, instanceAdministrator, linkLogin, regularLogin } from "@/test/db/factories";
import { removePerson } from "./service";

// Audit anonymity: the audit log outlives the data it describes, so its metadata carries field
// names, ids, enums, counts and dates, never a personal value. Running the person and removal scenarios with
// recognisable personal values, none may appear in any entry.

vi.mock("@/lib/storage", () => import("@/test/memory-storage"));

/** Personal values of the fixtures, as typed and as stored. */
const PERSONAL = {
    name: "Zélia Quintanilha",
    newName: "Zélia Q. Barros",
    email: "zelia.quintanilha@example.com",
    newEmail: "zelia.barros@example.com",
    phone: "(11) 97321-4455",
    storedPhone: "+5511973214455",
    newPhone: "+5511962227788",
    birthDate: "1984-03-09",
    notes: "Alergia a amendoim",
    churchOffice: "Diaconisa",
    guestFrom: "IASD Jardim Esperança",
    loginName: "Otávio Mendonça",
    loginNewName: "Otávio M. Lacerda",
    loginPhone: "+5511955443322",
    loginBirthDate: "1979-11-23",
    contactName: "Lucimar Fagundes",
    contactEmail: "lucimar.fagundes@example.com",
    contactPhone: "+5511944332211",
};

describe("audit metadata", () => {
    it("never carries a personal value through registering, editing, inviting, deactivating and removing people, nor the contact", async () => {
        const church = await createChurchRow();
        const admin = await regularLogin({ name: "Ana Admin" });
        await linkLogin(admin.login, church, { churchAdministrator: true });
        const context = await resolveChurchContext(admin.actor, { id: church.id });
        const sound = await createMinistry(context, { name: "Sound", description: null, icon: "audio-lines", color: "blue" });

        // A Person without a login, every field filled, invited, edited, deactivated and removed
        const zelia = await registerPerson(context, {
            name: PERSONAL.name,
            email: PERSONAL.email,
            phone: PERSONAL.phone,
            birthDate: PERSONAL.birthDate,
            guardian: { name: PERSONAL.contactName, email: PERSONAL.contactEmail, phone: PERSONAL.contactPhone },
            notes: PERSONAL.notes,
            churchOffice: PERSONAL.churchOffice,
            guest: true,
            guestFrom: PERSONAL.guestFrom,
            ministryIds: [sound.id],
            invite: true,
        });
        await updatePerson(context, zelia.id, {
            name: PERSONAL.newName,
            phone: PERSONAL.newPhone,
            notes: `${PERSONAL.notes}!`,
            guardian: { name: PERSONAL.loginName, email: PERSONAL.newEmail },
        });
        await sendInvitation(context, zelia.id, {});
        await updatePerson(context, zelia.id, { email: PERSONAL.newEmail });
        await sendInvitation(context, zelia.id, {});
        await cancelInvitation(context, zelia.id);
        await updatePerson(context, zelia.id, { active: false });
        await updatePerson(context, zelia.id, { active: true });
        await removePerson(context, zelia.id, { confirmation: PERSONAL.newName });

        // A login: its own profile, its role and leadership in the Church, its Instance account, then removed
        const otavio = await regularLogin({ name: PERSONAL.loginName });
        await linkLogin(otavio.login, church);
        await updateMyProfile(otavio.actor, {
            name: PERSONAL.loginNewName,
            phone: PERSONAL.loginPhone,
            birthDate: PERSONAL.loginBirthDate,
        });
        await updatePerson(context, otavio.login.personId, { churchOffice: PERSONAL.churchOffice, notes: PERSONAL.notes });
        await updatePerson(context, otavio.login.personId, { churchAdministrator: true });
        await nameMinistryLeader(context, sound.id, { personId: otavio.login.personId });
        await addMinistryPerson(context, sound.id, { personId: otavio.login.personId });
        await updateUser((await instanceAdministrator()).actor, otavio.login.id, { role: "admin", active: false });
        await removePerson(context, otavio.login.personId, { confirmation: PERSONAL.loginNewName });

        // The Church's Data protection contact, set and changed
        await updateChurch(admin.actor, church.id, { dataProtectionContact: { name: PERSONAL.contactName, email: PERSONAL.contactEmail } });
        await updateChurch(admin.actor, church.id, {
            dataProtectionContact: { name: PERSONAL.contactName, email: PERSONAL.contactEmail, phone: PERSONAL.contactPhone },
        });

        const entries = await db.auditLog.findMany({ select: { action: true, metadata: true } });
        expect(entries.map(({ action }) => action)).toEqual(
            expect.arrayContaining(["person.create", "user.update", "link.remove", "church.dataProtectionContact.update"]),
        );
        const leaks = entries.flatMap(({ action, metadata }) => {
            const text = JSON.stringify(metadata ?? null).toLowerCase();
            return Object.values(PERSONAL)
                .filter((value) => text.includes(value.toLowerCase()))
                .map((value) => ({ action, value }));
        });
        expect(leaks).toEqual([]);
    });
});
