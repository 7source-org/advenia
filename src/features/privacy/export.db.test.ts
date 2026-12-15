import { queuedEmails } from "@test/db/emails";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { afterEach, expect, it, vi } from "vitest";
import { exportAccountData } from "@/features/account/service";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, nameMinistryLeader, updateMinistryPersonPositions } from "@/features/ministries/service";
import { acceptInvitation, sendInvitation, getPerson, registerPerson, updatePerson } from "@/features/persons/service";
import { archivePosition, createPosition } from "@/features/positions/service";
import { addAssignment, getSchedule, publishSchedule, respondToAssignment } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { createService } from "@/features/services/service";
import { db } from "@/lib/db";
import { apiKeyActorFor, instanceAdministrator, createChurchRow, linkLogin, regularLogin } from "@test/db/factories";
import { managedPerson, publishedNotice } from "@test/db/privacy";
import { exportOwnChurchData, exportPersonData, getManagedData, getMyChurch, leaveChurch, removePerson } from "./service";

afterEach(() => vi.useRealTimers());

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
    const invitation = (await queuedEmails()).find((job) => job.template === "church-invite")!;
    await acceptInvitation(login.actor, invitation.props.url.split("/").at(-1)!, {});
    const data = await exportPersonData(context, login.login.personId);
    expect(data.identity.name).toBe("Login-owned identity");
    expect(data.notes).toBe("Local record");
    expect(data.history).toContainEqual(
        expect.objectContaining({ action: "person.create", fields: expect.arrayContaining(["name", "email", "notes"]) }),
    );
    expect(data.history).toContainEqual(expect.objectContaining({ action: "person.login-link", actor: { kind: "you", name: null } }));
});

it("includes published Assignments in Church data views and exports, isolates Churches and Drafts, preserves history on deactivation and detaches on removal", async () => {
    const { context, church } = await setup();
    await updateChurch(context.actor, church.id, { requireConsent: false, confirmationDeadlineDays: 2 });
    const other = await setup();
    await updateChurch(other.context.actor, other.church.id, { requireConsent: false });

    const person = await regularLogin({ name: "Clara History" });
    await linkLogin(person.login, church);
    await linkLogin(person.login, other.church);

    const music = await createMinistry(context, { name: "Music", description: null, icon: "music", color: "blue" });
    const vocals = await createPosition(context, music.id, { name: "Vocals", defaultCoverage: 1 });
    const welcome = await createMinistry(context, { name: "Welcome", description: null, icon: "users", color: "green" });
    const welcomePos = implicitPositionId(welcome.id);

    const otherMusic = await createMinistry(other.context, { name: "Other Sound", description: null, icon: "music", color: "blue" });
    const otherPos = implicitPositionId(otherMusic.id);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2028-11-01T12:00:00.000Z"));

    const pastService = await createService(context, {
        name: "November Sabbath",
        localDate: "2028-11-04",
        startTime: "09:00",
        endTime: "11:00",
        endsNextDay: false,
        ministries: [
            { ministryId: music.id, positions: [{ positionId: vocals.id }] },
            { ministryId: welcome.id, positions: [{ positionId: welcomePos }] },
        ],
    });
    const futureService = await createService(context, {
        name: "December Sabbath",
        localDate: "2028-12-09",
        startTime: "09:00",
        endTime: "11:00",
        endsNextDay: false,
        ministries: [
            { ministryId: music.id, positions: [{ positionId: vocals.id }] },
            { ministryId: welcome.id, positions: [{ positionId: welcomePos }] },
        ],
    });
    const otherService = await createService(other.context, {
        name: "Other Church Service",
        localDate: "2028-11-04",
        startTime: "09:00",
        endTime: "11:00",
        endsNextDay: false,
        ministries: [{ ministryId: otherMusic.id, positions: [{ positionId: otherPos }] }],
    });

    const pastMusicKey = { serviceId: pastService.id, ministryId: music.id };
    const pastWelcomeKey = { serviceId: pastService.id, ministryId: welcome.id };
    const futureMusicKey = { serviceId: futureService.id, ministryId: music.id };
    const futureDraftKey = { serviceId: futureService.id, ministryId: welcome.id };
    const otherKey = { serviceId: otherService.id, ministryId: otherMusic.id };

    const pastMusicDraft = await addAssignment(context, pastMusicKey, { personId: person.login.personId, positionId: vocals.id });
    const pastWelcomeDraft = await addAssignment(context, pastWelcomeKey, { personId: person.login.personId, positionId: welcomePos });
    await addAssignment(context, futureMusicKey, { personId: person.login.personId, positionId: vocals.id });
    await addAssignment(context, futureDraftKey, { personId: person.login.personId, positionId: welcomePos });
    await addAssignment(other.context, otherKey, { personId: person.login.personId, positionId: otherPos });

    await publishSchedule(context, pastMusicKey);
    await publishSchedule(context, pastWelcomeKey);
    await publishSchedule(context, futureMusicKey);
    // futureDraftKey stays Draft (must never leak into personal exports)
    await publishSchedule(other.context, otherKey);

    const personContext = await resolveChurchContext(person.actor, { id: church.id });
    const confirmedAt = new Date("2028-11-02T10:00:00.000Z");
    vi.setSystemTime(confirmedAt);
    await respondToAssignment(personContext, pastMusicKey, pastMusicDraft.positions[0]!.assignments[0]!.id, { response: "confirm" });
    const declinedAt = new Date("2028-11-02T11:00:00.000Z");
    vi.setSystemTime(declinedAt);
    await respondToAssignment(personContext, pastWelcomeKey, pastWelcomeDraft.positions[0]!.assignments[0]!.id, { response: "decline" });

    // Move clock past the November Sabbath (now historical) while December Sabbath stays in the future.
    vi.setSystemTime(new Date("2028-11-10T12:00:00.000Z"));

    // Admin export and self-service views include published Assignments in this Church only, never Drafts or other Churches.
    const adminExport = await exportPersonData(context, person.login.personId);
    expect(adminExport.assignments).toEqual([
        expect.objectContaining({
            status: "confirmed",
            respondedAt: confirmedAt,
            confirmationDeadline: "2028-11-02",
            service: expect.objectContaining({ id: pastService.id, name: "November Sabbath", localDate: "2028-11-04" }),
            ministry: { id: music.id, name: "Music" },
            position: { id: vocals.id, name: "Vocals" },
        }),
        expect.objectContaining({
            status: "declined",
            respondedAt: declinedAt,
            confirmationDeadline: "2028-11-02",
            service: expect.objectContaining({ id: pastService.id, name: "November Sabbath", localDate: "2028-11-04" }),
            ministry: { id: welcome.id, name: "Welcome" },
            position: { id: welcomePos, name: null },
        }),
        expect.objectContaining({
            status: "pending",
            respondedAt: null,
            confirmationDeadline: "2028-12-07",
            service: expect.objectContaining({ id: futureService.id, name: "December Sabbath", localDate: "2028-12-09" }),
            ministry: { id: music.id, name: "Music" },
            position: { id: vocals.id, name: "Vocals" },
        }),
    ]);
    expect(JSON.stringify(adminExport)).not.toContain("Other Church Service");

    const selfDetails = await getMyChurch(person.actor, church.id);
    expect(selfDetails.data.assignments).toEqual(adminExport.assignments);
    const fullExport = await exportOwnChurchData(person.actor);
    const churchBlock = fullExport.find((block) => block.church.id === church.id)!;
    const otherBlock = fullExport.find((block) => block.church.id === other.church.id)!;
    expect(churchBlock.assignments).toHaveLength(3);
    expect(otherBlock.assignments).toEqual([
        expect.objectContaining({ service: expect.objectContaining({ name: "Other Church Service" }) }),
    ]);

    // Deactivation frees future Assignments, preserves historical Assignments and responses in Schedules and exports.
    await updatePerson(context, person.login.personId, { active: false });
    const afterDeactivationExport = await exportPersonData(context, person.login.personId);
    expect(afterDeactivationExport.assignments).toHaveLength(2);
    expect(afterDeactivationExport.assignments.map(({ status }) => status)).toEqual(["confirmed", "declined"]);
    expect((await getSchedule(context, pastMusicKey)).positions[0]!.assignments[0]).toMatchObject({
        status: "confirmed",
        respondedAt: confirmedAt,
        person: expect.objectContaining({ name: "Clara History" }),
    });
    expect((await getSchedule(context, futureMusicKey)).positions[0]!.assignments).toEqual([]);

    // Self-service removal (leaving the Church) detaches historical Assignments while preserving historical responses!
    await leaveChurch(person.actor, church.id, { confirmation: church.name });
    const historicalMusic = await getSchedule(context, pastMusicKey);
    expect(historicalMusic.positions[0]!.assignments).toEqual([
        expect.objectContaining({
            status: "confirmed",
            respondedAt: confirmedAt,
            person: null,
            awaitingConsent: false,
        }),
    ]);
    expect(JSON.stringify(historicalMusic)).not.toContain("Clara History");
    const historicalWelcome = await getSchedule(context, pastWelcomeKey);
    expect(historicalWelcome.positions[0]!.assignments).toEqual([
        expect.objectContaining({
            status: "declined",
            respondedAt: declinedAt,
            person: null,
            awaitingConsent: false,
        }),
    ]);

    // Re-linking the same Login later never returns previously anonymised historical Assignments.
    await linkLogin(person.login, church);
    const afterRelinkExport = await exportPersonData(context, person.login.personId);
    expect(afterRelinkExport.assignments).toEqual([]);
    expect((await getMyChurch(person.actor, church.id)).data.assignments).toEqual([]);
});

it("includes each Ministry's Position scope and active selected Position names in ChurchDataBlock and cleans them up on Removal", async () => {
    const { context, church } = await setup();
    const other = await createChurchRow({ name: "Other Church", defaultLanguage: "en" });
    const otherAdmin = await regularLogin({ name: "Other Admin" });
    await linkLogin(otherAdmin.login, other, { churchAdministrator: true });
    const otherContext = await resolveChurchContext(otherAdmin.actor, { id: other.id });

    const person = await regularLogin({ name: "Daniel Positions", email: "daniel.positions@example.com" });
    await linkLogin(person.login, church);
    await linkLogin(person.login, other);

    const music = await createMinistry(context, { name: "Music", description: null, icon: "music", color: "violet" });
    const sound = await createMinistry(context, { name: "Sound", description: null, icon: "audio-lines", color: "blue" });
    const welcome = await createMinistry(context, { name: "Welcome", description: null, icon: "door-open", color: "amber" });
    const keyboard = await createPosition(context, music.id, { name: "Keyboard", defaultCoverage: 1 });
    const guitar = await createPosition(context, music.id, { name: "Guitar", defaultCoverage: 1 });

    await addMinistryPerson(context, music.id, { personId: person.login.personId });
    await updateMinistryPersonPositions(context, music.id, person.login.personId, {
        allPositions: false,
        positionIds: [keyboard.id, guitar.id],
    });
    await archivePosition(context, music.id, guitar.id);
    await addMinistryPerson(context, sound.id, { personId: person.login.personId });
    await nameMinistryLeader(context, welcome.id, { personId: person.login.personId });

    // Other Church Ministry and Position must stay isolated to its own block
    const youth = await createMinistry(otherContext, { name: "Youth", description: null, icon: "users", color: "green" });
    const host = await createPosition(otherContext, youth.id, { name: "Host", defaultCoverage: 1 });
    await addMinistryPerson(otherContext, youth.id, { personId: person.login.personId });
    await updateMinistryPersonPositions(otherContext, youth.id, person.login.personId, {
        allPositions: false,
        positionIds: [host.id],
    });

    const expectedMinistries = [
        expect.objectContaining({ name: "Music", serving: true, leader: false, allPositions: false, positions: ["Keyboard"] }),
        expect.objectContaining({ name: "Sound", serving: true, leader: false, allPositions: true, positions: [] }),
        expect.objectContaining({ name: "Welcome", serving: false, leader: true, allPositions: null, positions: [] }),
    ];

    const adminExport = await exportPersonData(context, person.login.personId);
    expect(adminExport.ministries).toEqual(expectedMinistries);
    expect(JSON.stringify(adminExport.ministries)).not.toContain("Guitar");
    expect(JSON.stringify(adminExport.ministries)).not.toContain("Youth");
    expect(JSON.stringify(adminExport.ministries)).not.toContain("Host");

    const myChurch = await getMyChurch(person.actor, church.id);
    expect(myChurch.data.ministries).toEqual(expectedMinistries);

    const accountExport = await exportAccountData(person.actor);
    const churchBlock = accountExport.links.find((block) => block.church.id === church.id)!;
    const otherBlock = accountExport.links.find((block) => block.church.id === other.id)!;
    expect(churchBlock.ministries).toEqual(expectedMinistries);
    expect(otherBlock.ministries).toEqual([
        expect.objectContaining({ name: "Youth", serving: true, leader: false, allPositions: false, positions: ["Host"] }),
    ]);

    // Also verify getManagedData (consent management token surface) exposes the same Ministry Position scope
    await publishedNotice(context);
    const managed = await managedPerson(context, { name: "Miriam Managed", email: "miriam.managed@example.com" });
    await addMinistryPerson(context, music.id, { personId: managed.person.id });
    await updateMinistryPersonPositions(context, music.id, managed.person.id, {
        allPositions: false,
        positionIds: [keyboard.id],
    });
    await addMinistryPerson(context, sound.id, { personId: managed.person.id });
    const managedData = await getManagedData(null, managed.manageToken);
    expect(managedData.ministries).toEqual([
        expect.objectContaining({ name: "Music", serving: true, leader: false, allPositions: false, positions: ["Keyboard"] }),
        expect.objectContaining({ name: "Sound", serving: true, leader: false, allPositions: true, positions: [] }),
    ]);

    // Removal leaves no orphaned MinistryPersonPosition records behind for the removed Link
    expect(await db.ministryPersonPosition.count({ where: { positionId: { in: [keyboard.id, guitar.id] } } })).toBe(3);
    await removePerson(context, person.login.personId, { confirmation: "Daniel Positions" });
    expect(await db.ministryPersonPosition.count({ where: { positionId: { in: [keyboard.id, guitar.id] } } })).toBe(1);
    // Other Church's selection stays untouched
    expect(await db.ministryPersonPosition.count({ where: { positionId: host.id } })).toBe(1);
});
