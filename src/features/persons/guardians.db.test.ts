import { expect, it } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { createChurchRow, linkLogin, regularLogin, ministryRow } from "@/test/db/factories";
import { listMinistryPeopleQuery } from "@/features/ministries/schemas";
import { listMinistryPeople, nameMinistryLeader } from "@/features/ministries/service";
import { registerPerson, getPerson, updatePerson } from "./service";

it("registers a minor without their own contact and requires it when removing the Guardian", async () => {
    const admin = await regularLogin();
    const church = await createChurchRow();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    const context = await resolveChurchContext(admin.actor, { id: church.id });
    const person = await registerPerson(context, {
        name: "Young person",
        guardian: { name: "Guardian", email: "GUARDIAN@example.com", phone: "(11) 99999-0000" },
    });
    expect(person).toMatchObject({
        minor: true,
        email: null,
        guardian: { name: "Guardian", email: "guardian@example.com", phone: "+5511999990000" },
    });
    await expect(updatePerson(context, person.id, { guardian: null })).rejects.toMatchObject({ code: "CONTACT_REQUIRED" });
    expect(await updatePerson(context, person.id, { guardian: null, email: "young@example.com" })).toMatchObject({
        minor: false,
        guardian: null,
    });
});

it("requires the Guardian's contact and permits siblings to share it", async () => {
    const admin = await regularLogin();
    const church = await createChurchRow();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    const context = await resolveChurchContext(admin.actor, { id: church.id });
    await expect(registerPerson(context, { name: "Child", guardian: { name: "Parent" } })).rejects.toMatchObject({
        code: "GUARDIAN_CONTACT_REQUIRED",
    });
    const guardian = { name: "Parent", phone: "+5511999990000" };
    await registerPerson(context, { name: "First sibling", guardian });
    expect(await registerPerson(context, { name: "Second sibling", guardian })).toMatchObject({ minor: true });
});

it("lets leaders register minors but never read or edit the Guardian, including their own", async () => {
    const admin = await regularLogin();
    const leader = await regularLogin();
    const church = await createChurchRow();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    await linkLogin(leader.login, church);
    const context = await resolveChurchContext(admin.actor, { id: church.id });
    const ministry = await ministryRow(church, "Children");
    await nameMinistryLeader(context, ministry.id, { personId: leader.login.personId });
    const leaderContext = await resolveChurchContext(leader.actor, { id: church.id });
    const child = await registerPerson(leaderContext, {
        name: "Child",
        guardian: { name: "Parent", email: "parent@example.com" },
        ministryIds: [ministry.id],
    });
    expect(child.minor).toBe(true);
    expect((await listMinistryPeople(leaderContext, ministry.id, listMinistryPeopleQuery.parse({}))).data).toEqual([
        expect.objectContaining({ personId: child.id, minor: true }),
    ]);
    expect(child).not.toHaveProperty("guardian");
    expect(await getPerson(context, child.id)).toMatchObject({ guardian: { name: "Parent" } });
    await expect(updatePerson(leaderContext, child.id, { guardian: null })).rejects.toMatchObject({ status: 403 });
    await updatePerson(context, leader.login.personId, { guardian: { name: "Their parent", email: "parent@example.com" } });
    expect(await getPerson(leaderContext, leader.login.personId)).not.toHaveProperty("guardian");
});
