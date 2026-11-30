import { expect, it } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { createChurchRow, linkLogin, regularLogin, ministryRow } from "@/test/db/factories";
import {
    listLeaderCandidatesQuery,
    listPeopleCandidatesQuery,
    listMinistryLeadersQuery,
    listMinistriesQuery,
    listMinistryPeopleQuery,
} from "@/features/ministries/schemas";
import {
    listLeaderCandidates,
    listPeopleCandidates,
    listMinistryLeaders,
    listMinistries,
    listMinistryPeople,
    nameMinistryLeader,
} from "@/features/ministries/service";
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

it("identifies the Guardian's phone when its validation fails", async () => {
    const admin = await regularLogin();
    const church = await createChurchRow();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    const context = await resolveChurchContext(admin.actor, { id: church.id });
    await expect(registerPerson(context, { name: "Child", guardian: { name: "Guardian", phone: "invalid" } })).rejects.toMatchObject({
        code: "PHONE_INVALID",
        details: { field: "guardian.phone" },
    });
});

it("shows the minor mark on leaders and candidates to administrators and leaders, never to ordinary readers", async () => {
    const admin = await regularLogin();
    const leader = await regularLogin();
    const reader = await regularLogin();
    const church = await createChurchRow();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    await linkLogin(leader.login, church);
    await linkLogin(reader.login, church);
    const context = await resolveChurchContext(admin.actor, { id: church.id });
    const ministry = await ministryRow(church, "Music");
    await nameMinistryLeader(context, ministry.id, { personId: leader.login.personId });
    await updatePerson(context, leader.login.personId, { guardian: { name: "Guardian", phone: "+5511999990000" } });
    const leaderContext = await resolveChurchContext(leader.actor, { id: church.id });
    expect((await listMinistryLeaders(leaderContext, ministry.id, listMinistryLeadersQuery.parse({}))).data).toEqual([
        expect.objectContaining({ personId: leader.login.personId, minor: true }),
    ]);
    expect((await listMinistries(context, listMinistriesQuery.parse({}))).data[0]?.leaders).toEqual([
        expect.objectContaining({ personId: leader.login.personId, minor: true }),
    ]);
    const readerContext = await resolveChurchContext(reader.actor, { id: church.id });
    expect((await listMinistryLeaders(readerContext, ministry.id, listMinistryLeadersQuery.parse({}))).data[0]).not.toHaveProperty("minor");
    expect((await listMinistries(readerContext, listMinistriesQuery.parse({}))).data[0]?.leaders[0]).not.toHaveProperty("minor");
    const candidate = await regularLogin({ name: "Minor Candidate" });
    await linkLogin(candidate.login, church);
    await updatePerson(context, candidate.login.personId, { guardian: { name: "Guardian", phone: "+5511999990000" } });
    const query = { search: "Minor Candidate" };
    expect((await listLeaderCandidates(leaderContext, ministry.id, listLeaderCandidatesQuery.parse(query))).data[0]).toMatchObject({
        minor: true,
    });
    expect((await listPeopleCandidates(leaderContext, ministry.id, listPeopleCandidatesQuery.parse(query))).data[0]).toMatchObject({
        minor: true,
    });
});
