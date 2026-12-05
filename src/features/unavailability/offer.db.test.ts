import { describe, expect, it } from "vitest";
import { type ChurchContext, resolveChurchContext } from "@/features/churches/service";
import { createMinistry } from "@/features/ministries/service";
import { updatePreferences } from "@/features/preferences/service";
import { addAssignment, publishSchedule, respondToAssignment } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { changeServiceStatus } from "@/features/services/service";
import { updatePerson } from "@/features/persons/service";
import { db } from "@/lib/db";
import { administeredChurch, linkLogin, regularLogin } from "@/test/db/factories";
import { at, captureEmails, churchWithTwoMinistries, serviceFor } from "@/test/db/notifications";
import { createUnavailabilitySchema, updateUnavailabilitySchema } from "./schemas";
import { createChurchUnavailability, createMyUnavailability, updateMyUnavailability } from "./service";

captureEmails();

const t = ((key: string) => key) as never;
const input = (value: Record<string, unknown>) => createUnavailabilitySchema(t).parse(value);
const changes = (value: Record<string, unknown>) => updateUnavailabilitySchema(t).parse(value);

/** Rosa serves in Central Church (Music, Welcome) and in Hill Church (Youth); the clock at 2028-10-15 12:00 UTC. */
async function rosaInTwoChurches() {
    const central = await churchWithTwoMinistries();
    const hill = await administeredChurch({ name: "Hill Church" });
    const youth = await createMinistry(hill.context, { name: "Youth", icon: "users", description: null });
    const { login, actor } = await regularLogin({ name: "Rosa", email: "rosa@example.com" });
    for (const church of [central.church, hill.church]) await linkLogin(login, church);
    await updatePreferences(actor, { locale: "en" });
    return { central, hill: { ...hill, youth }, rosa: { actor, personId: login.personId } };
}

/** Rosa assigned to a 09:00–10:30 Service on `localDate`, its Schedule published unless `draft`. */
async function assigned(context: ChurchContext, ministryId: string, personId: string, localDate: string, { draft = false } = {}) {
    const service = await serviceFor(context, [ministryId], localDate);
    const key = { serviceId: service.id, ministryId };
    const added = await addAssignment(context, key, { personId, positionId: implicitPositionId(ministryId) });
    const schedule = draft ? added : await publishSchedule(context, key);
    const assignment = schedule.positions.flatMap(({ assignments }) => assignments).find(({ person }) => person?.personId === personId)!;
    return { service, key, assignmentId: assignment.id, publishedAt: schedule.publishedAt };
}

describe("Declaring my own Unavailability over published Assignments", () => {
    it("lists my published Assignments it covers in every Church, never a Draft", async () => {
        const { central, hill, rosa } = await rosaInTwoChurches();
        const music = await assigned(central.context, central.music.id, rosa.personId, "2028-11-04");
        const youth = await assigned(hill.context, hill.youth.id, rosa.personId, "2028-11-05");
        await assigned(central.context, central.welcome.id, rosa.personId, "2028-11-05", { draft: true });
        // Outside the period
        await assigned(central.context, central.music.id, rosa.personId, "2028-11-11");
        at("2028-10-16T12:00:00Z");

        const created = await createMyUnavailability(rosa.actor, input({ kind: "dates", startDate: "2028-11-04", endDate: "2028-11-05" }));

        expect(created.affectedAssignments).toEqual([
            {
                id: music.assignmentId,
                church: { id: central.church.id, name: "Central Church" },
                ministry: { id: central.music.id, name: "Music" },
                service: {
                    id: music.service.id,
                    name: "Worship 2028-11-04",
                    localDate: "2028-11-04",
                    startTime: "09:00",
                    endTime: "10:30",
                    endsNextDay: false,
                    timeZone: "America/Sao_Paulo",
                    startsAt: new Date("2028-11-04T12:00:00Z"),
                    endsAt: new Date("2028-11-04T13:30:00Z"),
                },
                position: null,
                status: "pending",
                publishedAt: music.publishedAt,
            },
            expect.objectContaining({
                id: youth.assignmentId,
                church: { id: hill.church.id, name: "Hill Church" },
                ministry: { id: hill.youth.id, name: "Youth" },
            }),
        ]);
    });

    it("leaves out paused Services and the Churches where my Link is inactive", async () => {
        const { central, hill, rosa } = await rosaInTwoChurches();
        const welcome = await assigned(central.context, central.welcome.id, rosa.personId, "2028-11-04");
        const paused = await assigned(central.context, central.music.id, rosa.personId, "2028-11-04");
        await db.service.update({ where: { id: paused.service.id }, data: { pausedAt: new Date() } });
        await assigned(hill.context, hill.youth.id, rosa.personId, "2028-11-04");
        await updatePerson(hill.context, rosa.personId, { active: false });

        const created = await createMyUnavailability(rosa.actor, input({ kind: "dates", startDate: "2028-11-04" }));

        expect(created.affectedAssignments.map(({ id }) => id)).toEqual([welcome.assignmentId]);
    });

    it("leaves out Declined Assignments and cancelled or ended Services", async () => {
        const { central, rosa } = await rosaInTwoChurches();
        await assigned(central.context, central.music.id, rosa.personId, "2028-10-20");
        const cancelled = await assigned(central.context, central.welcome.id, rosa.personId, "2028-10-25");
        const declined = await assigned(central.context, central.music.id, rosa.personId, "2028-10-27");
        const kept = await assigned(central.context, central.welcome.id, rosa.personId, "2028-10-27");
        await changeServiceStatus(central.context, cancelled.service.id, "cancel");
        const own = await resolveChurchContext(rosa.actor, { id: central.church.id });
        await respondToAssignment(own, declined.key, declined.assignmentId, { response: "decline" });
        await respondToAssignment(own, kept.key, kept.assignmentId, { response: "confirm" });
        // The Service of the 20th ended at 10:30 in São Paulo
        at("2028-10-20T14:00:00Z");

        const created = await createMyUnavailability(rosa.actor, input({ kind: "dates", startDate: "2028-10-20", endDate: "2028-10-31" }));

        expect(created.affectedAssignments.map(({ id, status }) => ({ id, status }))).toEqual([
            { id: kept.assignmentId, status: "confirmed" },
        ]);
    });

    it("lists on an edit only the Assignments the new period newly covers", async () => {
        const { central, rosa } = await rosaInTwoChurches();
        await assigned(central.context, central.music.id, rosa.personId, "2028-11-04");
        const later = await assigned(central.context, central.music.id, rosa.personId, "2028-11-11");
        const declared = await createMyUnavailability(rosa.actor, input({ kind: "dates", startDate: "2028-11-04" }));
        expect(declared.affectedAssignments).toHaveLength(1);

        const edited = await updateMyUnavailability(rosa.actor, declared.id, changes({ endDate: "2028-11-11" }));

        expect(edited.affectedAssignments.map(({ id }) => id)).toEqual([later.assignmentId]);
        // Unchanged period: nothing new to offer
        const again = await updateMyUnavailability(rosa.actor, declared.id, changes({ reason: "Trip" }));
        expect(again.affectedAssignments).toEqual([]);
    });

    it("covers a weekly one by its weekday and hours", async () => {
        const { central, rosa } = await rosaInTwoChurches();
        // 2028-11-04 is a Saturday; the Services run 09:00–10:30
        const saturday = await assigned(central.context, central.music.id, rosa.personId, "2028-11-04");
        await assigned(central.context, central.music.id, rosa.personId, "2028-11-05");

        const morning = await createMyUnavailability(
            rosa.actor,
            input({ kind: "weekly", weekday: 6, startTime: "08:00", endTime: "09:30" }),
        );
        const evening = await createMyUnavailability(
            rosa.actor,
            input({ kind: "weekly", weekday: 6, startTime: "10:30", endTime: "12:00" }),
        );

        expect(morning.affectedAssignments.map(({ id }) => id)).toEqual([saturday.assignmentId]);
        // Back to back with the Service: no overlap
        expect(evening.affectedAssignments).toEqual([]);
    });

    it("offers nothing over one a Church recorded, even when the person edits it", async () => {
        const { central, rosa } = await rosaInTwoChurches();
        await assigned(central.context, central.music.id, rosa.personId, "2028-11-04");
        const recorded = await createChurchUnavailability(
            central.context,
            rosa.personId,
            input({ kind: "dates", startDate: "2028-11-05" }),
        );
        expect(recorded).not.toHaveProperty("affectedAssignments");

        const edited = await updateMyUnavailability(rosa.actor, recorded.id, changes({ startDate: "2028-11-04" }));

        expect(edited.affectedAssignments).toEqual([]);
    });
});
