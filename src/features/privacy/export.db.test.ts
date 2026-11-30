import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { expect, it } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { createMinistry, nameMinistryLeader, addMinistryPerson } from "@/features/ministries/service";
import { acceptInvitation, sendInvitation, getPerson, registerPerson, updatePerson } from "@/features/persons/service";
import { apiKeyActorFor, instanceAdministrator, createChurchRow, linkLogin, regularLogin, queuedJobs } from "@/test/db/factories";
import { exportPersonData, removePerson } from "./service";

async function setup() {
    const admin = await regularLogin({ name: "Church Administrator" });
    const church = await createChurchRow({ defaultLanguage: "en" });
    await linkLogin(admin.login, church, { churchAdministrator: true });
    const context = await resolveChurchContext(admin.actor, { id: church.id });
    return { admin, church, context };
}

it("exports identity, the Link, serving and leading, Guardian, Invitation, notes and field-only history", async () => {
    const { context, church } = await setup();
    const person = await registerPerson(context, {
        name: "Young Visitor",
        email: "visitor@example.com",
        birthDate: "2015-04-12",
        language: "pt-BR",
        guardian: { name: "Guardian", phone: "+5511999990000" },
        guest: true,
        guestFrom: "Another congregation",
        churchOffice: "Helper",
        notes: "Private pastoral notes",
        invite: true,
    });
    const ministry = await createMinistry(context, { name: "Music", description: null, icon: "music", color: "blue" });
    await addMinistryPerson(context, ministry.id, { personId: person.id });
    await updatePerson(context, person.id, { notes: "Updated pastoral notes" });
    const data = await exportPersonData(context, person.id);
    expect(data).toMatchObject({
        church: { id: church.id, name: church.name },
        identity: {
            name: "Young Visitor",
            email: "visitor@example.com",
            phone: null,
            photo: null,
            birthDate: "2015-04-12",
            language: "pt-BR",
        },
        link: {
            churchOffice: "Helper",
            guest: true,
            guestFrom: "Another congregation",
            active: true,
            deactivatedAt: null,
            deactivationCause: null,
            linkedAt: person.createdAt,
            removalAt: null,
        },
        ministries: [expect.objectContaining({ name: "Music", serving: true, leader: false })],
        consent: { state: "notRequested" },
        guardian: { name: "Guardian", phone: "+5511999990000", email: null },
        invitation: { state: "pending", asChurchAdministrator: false },
        notes: "Updated pastoral notes",
        history: expect.arrayContaining([
            expect.objectContaining({
                action: "person.update",
                actor: { kind: "person", name: "Church Administrator" },
                fields: ["notes"],
            }),
        ]),
    });
    expect(JSON.stringify(data.history)).not.toMatch(/pastoral|visitor@example|Another congregation/);
    expect(JSON.stringify(data)).not.toMatch(/nonce|tokenHash|consentRecipient/);
});

it("isolates a login's block and history by Church, includes inactive Links and labels their own acts as you", async () => {
    const { context, admin, church } = await setup();
    const other = await createChurchRow({ name: "Other Church" });
    await linkLogin(admin.login, other, { churchAdministrator: true });
    const otherContext = await resolveChurchContext(admin.actor, { id: other.id });
    await updatePerson(otherContext, admin.login.personId, { notes: "Other Church secret" });
    await updatePerson(context, admin.login.personId, { churchOffice: "Elder", notes: "Own Church notes" });
    const ministry = await createMinistry(context, { name: "Local Music", description: null, icon: "music", color: "blue" });
    await nameMinistryLeader(context, ministry.id, { personId: admin.login.personId });
    const data = await exportPersonData(context, admin.login.personId);
    expect(data.ministries).toEqual([expect.objectContaining({ name: "Local Music", serving: false, leader: true })]);
    expect(data.history).toContainEqual(
        expect.objectContaining({ action: "ministry.leader-add", actor: { kind: "you", name: null }, fields: [] }),
    );
    expect(data.history).toContainEqual(
        expect.objectContaining({ action: "person.update", actor: { kind: "you", name: null }, fields: ["churchOffice", "notes"] }),
    );
    expect(JSON.stringify(data)).not.toContain("Other Church");
    const person = await registerPerson(context, { name: "Inactive", email: "inactive@example.com" });
    await updatePerson(context, person.id, { active: false });
    expect((await exportPersonData(context, person.id)).link).toMatchObject({
        active: false,
        deactivatedAt: expect.any(Date),
        deactivationCause: "administrator",
    });
    await expect(exportPersonData(otherContext, person.id)).rejects.toMatchObject({ code: "PERSON_NOT_FOUND" });
    expect(church.id).not.toBe(other.id);
});

it("replaces a removed actor's name without losing their actions", async () => {
    const { context, church } = await setup();
    const editor = await regularLogin({ name: "Removed Editor" });
    await linkLogin(editor.login, church, { churchAdministrator: true });
    const editorContext = await resolveChurchContext(editor.actor, { id: church.id });
    const person = await registerPerson(context, { name: "Subject", email: "subject@example.com" });
    await updatePerson(editorContext, person.id, { notes: "Keep history" });
    await removePerson(context, editor.login.personId, { confirmation: "Removed Editor" });
    const data = await exportPersonData(context, person.id);
    expect(data.history).toContainEqual(
        expect.objectContaining({ action: "person.update", actor: { kind: "removed", name: null }, fields: ["notes"] }),
    );
    expect(JSON.stringify(data)).not.toContain("Removed Editor");
});

it("audits exports and shares ten exports per actor per hour between sessions and keys", async () => {
    const { context, admin, church } = await setup();
    const person = await registerPerson(context, { name: "Exported", email: "exported@example.com" });
    const keyContext = await resolveChurchContext(apiKeyActorFor(admin.login), { id: church.id });
    for (let n = 0; n < 10; n++) await exportPersonData(n % 2 ? context : keyContext, person.id);
    await expect(exportPersonData(context, person.id)).rejects.toMatchObject({ status: 429 });
    const history = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "person.export", entityId: person.id }));
    expect(history.pagination.total).toBe(10);
});

it("refuses Ministry leaders, the Instance administrator and another Church", async () => {
    const { context, church } = await setup();
    const person = await registerPerson(context, { name: "Private", email: "private@example.com" });
    const leader = await regularLogin();
    await linkLogin(leader.login, church);
    const ministry = await createMinistry(context, { name: "Leadership", description: null, icon: "music", color: "blue" });
    await nameMinistryLeader(context, ministry.id, { personId: leader.login.personId });
    const leaderContext = await resolveChurchContext(leader.actor, { id: church.id });
    expect(await getPerson(leaderContext, person.id)).not.toHaveProperty("notes");
    await expect(exportPersonData(leaderContext, person.id)).rejects.toMatchObject({ status: 403 });
    const instance = await instanceAdministrator();
    const instanceContext = await resolveChurchContext(instance.actor, { id: church.id });
    await expect(exportPersonData(instanceContext, person.id)).rejects.toMatchObject({ status: 403 });
    const other = await setup();
    await expect(exportPersonData(other.context, person.id)).rejects.toMatchObject({ code: "PERSON_NOT_FOUND" });
});

it("keeps the Church's pre-login history after merging an Invitation into an existing login", async () => {
    const { context } = await setup();
    const login = await regularLogin({ name: "Login-owned identity" });
    const registered = await registerPerson(context, { name: "Before the login", email: login.login.email, notes: "Local record" });
    await sendInvitation(context, registered.id, {});
    const invitation = (await queuedJobs("email.send")).find((job) => job.template === "church-invite")!;
    await acceptInvitation(login.actor, invitation.props.url.split("/").at(-1)!, {});
    const data = await exportPersonData(context, login.login.personId);
    expect(data.identity.name).toBe("Login-owned identity");
    expect(data.notes).toBe("Local record");
    expect(data.history).toContainEqual(
        expect.objectContaining({ action: "person.create", fields: expect.arrayContaining(["name", "email", "notes"]) }),
    );
    expect(data.history).toContainEqual(expect.objectContaining({ action: "person.login-link", actor: { kind: "you", name: null } }));
});
