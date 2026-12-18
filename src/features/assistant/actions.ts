import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { getChurchExportContents, requestChurchExport } from "@/features/church-transfer/service";
import { createChurch, deleteChurch, getChurch, updateChurch } from "@/features/churches/service";
import { createChurchSchema, updateChurchSchema } from "@/features/churches/schemas";
import {
    addMinistryPerson,
    createMinistry,
    deleteMinistry,
    getMinistry,
    nameMinistryLeader,
    removeMinistryLeader,
    removeMinistryPerson,
    updateMinistry,
} from "@/features/ministries/service";
import { createMinistrySchema, updateMinistrySchema } from "@/features/ministries/schemas";
import { getPerson, registerPerson, updatePerson } from "@/features/persons/service";
import { registerPersonSchema, updatePersonSchema } from "@/features/persons/schemas";
import { archivePosition, createPosition, getPosition, updatePosition } from "@/features/positions/service";
import { createPositionSchema, updatePositionSchema } from "@/features/positions/schemas";
import { previewConsentRecipients, removePerson, requestAllConsent, resendPendingConsent } from "@/features/privacy/service";
import { applyMonthSchedulesAutoFill, previewMonthSchedulesAutoFill } from "@/features/schedules/auto-fill";
import {
    addAssignment,
    discardDraft,
    getSchedule,
    previewMonthlyPublication,
    publishMonthSchedules,
    publishSchedule,
    removeAssignment,
    removeSchedule,
    resendAssignmentNotification,
    respondToAssignment,
} from "@/features/schedules/service";
import { monthPublishSelectionItemSchema } from "@/features/schedules/schemas";
import { changeServiceStatus, createService, deleteService, getService, updateService } from "@/features/services/service";
import { createServiceSchema, updateServiceSchema } from "@/features/services/schemas";
import { getEvolutionSettings, getMetaSettings, updateEvolutionSettings, updateMetaSettings } from "@/features/whatsapp/service";
import { getAI, changeAI } from "./instance";
import { safeguards } from "./schemas";
import { getSwapOptions, acceptSwap, createSwap, getSwap, refuseSwap, withdrawSwap } from "@/features/swaps/service";
import { createSwapSchema } from "@/features/swaps/schemas";
import { createMyUnavailability } from "@/features/unavailability/service";
import {
    changes,
    day,
    defineTool,
    grounded,
    hour,
    hours,
    id,
    manages,
    month,
    monthName,
    today,
    unavailabilityTable,
    validation as v,
    type Prepared,
    type Tool,
    type ToolContext,
} from "./toolkit";

// The assistant's actions: every Advenia change it may make, each through the feature's own service with the Person's
// own Church context (its authorization, rules, locks, Notifications and audit), as the Church confirms it. Each one
// says what it will do (`prepare`) and reads its target's state, so a confirmation is invalidated when the target
// changes before approval, and passes the version it was shown to the service, which refuses a newer one.

type Key = { serviceId: string; ministryId: string };
/** The Schedule an input names, and nothing else of it: services take the key alone. */
const keyOf = ({ serviceId, ministryId }: Key): Key => ({ serviceId, ministryId });
const key = z.strictObject({ request: grounded, serviceId: id, ministryId: id });
const managesMinistries = (c: ToolContext) => can(c.church, "church:manage-ministries") || manages(c);
const managesServices = (c: ToolContext) => can(c.church, "church:manage-services");
const managesPeople = (c: ToolContext) => can(c.church, "church:manage-people");
/** A name in a summary, or "none" when the Person may not see it (the service still decides what they may do). */
const named = async (c: ToolContext, read: Promise<{ name: string | null }>) =>
    read.then(
        (row) => row.name ?? c.t("none"),
        (error: unknown) => (error instanceof ApiError ? c.t("none") : Promise.reject(error)),
    );

/** A Schedule as a confirmation shows it: its roster, and the state that, changed, invalidates the confirmation. */
async function scheduleTarget(c: ToolContext, at: Key) {
    const schedule = await getSchedule(c.church, keyOf(at));
    const where = { ministry: schedule.ministry.name, service: schedule.service.name, date: day(c, schedule.service.localDate) };
    const roster = schedule.positions.flatMap((p) =>
        p.assignments.map((a) => `${p.name ?? c.t("none")}: ${a.person?.name ?? c.t("none")} (${c.t(`status.${a.status}`)})`),
    );
    const state = {
        status: schedule.status,
        roster: schedule.positions.map((p) => [p.positionId, p.vacancies, p.assignments.map((a) => [a.id, a.status])]),
    };
    return { schedule, where, roster, state, version: schedule.id ? schedule.updatedAt : undefined };
}
/** A Schedule the assistant may change on its own: a Draft, or none yet. A published one is never changed here. */
async function draftOf(c: ToolContext, at: Key) {
    const schedule = await getSchedule(c.church, keyOf(at));
    if (schedule.status === "published")
        throw ApiError.conflict("Only a Draft Schedule changes without confirmation", "AI_TOOL_PUBLISHED_SCHEDULE");
    return schedule;
}
const draftTarget = async (c: ToolContext, at: Key, title: string): Promise<Prepared> => {
    const target = await scheduleTarget(c, at);
    if (target.schedule.status === "published") throw ApiError.conflict("Only a Draft Schedule changes here", "AI_TOOL_PUBLISHED_SCHEDULE");
    return { title: c.t(title, target.where), lines: target.roster, state: target.state, version: target.version };
};
const done = (output: Record<string, unknown> = {}) => ({ output: { done: true, ...output } });

const personal: Tool[] = [
    defineTool({
        name: "record_my_unavailability",
        description:
            'Records the person\'s own Unavailability. Only when they explicitly and unambiguously give the period (a day or days, optionally hours); when it is vague ("sometime next month"), ask instead.',
        impact: "action",
        input: z.strictObject({
            request: grounded,
            startDate: z.iso.date(),
            endDate: z.iso.date().optional(),
            startTime: z
                .string()
                .regex(/^\d{2}:\d{2}$/)
                .optional(),
            endTime: z
                .string()
                .regex(/^\d{2}:\d{2}$/)
                .optional(),
        }),
        available: () => true,
        prepare: async (c, input) => ({
            title: c.t("confirm.record_my_unavailability", {
                from: day(c, input.startDate),
                to: day(c, input.endDate ?? input.startDate),
            }),
            lines: [input.startTime && input.endTime ? hours(c, input.startTime, input.endTime) : c.t("allDay")],
        }),
        async run(c, input) {
            if (input.startDate < today(c).toString()) throw ApiError.badRequest("The period has passed", "AI_TOOL_PAST_PERIOD");
            const saved = await createMyUnavailability(c.actor, {
                kind: "dates",
                startDate: input.startDate,
                endDate: input.endDate && input.endDate !== input.startDate ? input.endDate : null,
                weekday: null,
                startTime: input.startTime ?? null,
                endTime: input.endTime ?? null,
                reason: null,
            });
            return {
                output: { recorded: true, id: saved.id, affectedAssignments: saved.affectedAssignments.length },
                blocks: [unavailabilityTable(c, c.t("recorded"), [saved])],
            };
        },
    }),
    defineTool({
        name: "respond_to_assignment",
        description: "Confirms or declines one of the person's own pending Assignments, as they explicitly asked.",
        impact: "action",
        input: key.extend({ assignmentId: id, response: z.enum(["confirm", "decline"]) }),
        available: (c) => can(c.church, "church:schedules") && !!c.church.link,
        async prepare(c, input) {
            const target = await scheduleTarget(c, input);
            const assignment = target.schedule.positions.flatMap((p) => p.assignments).find((a) => a.id === input.assignmentId);
            if (!assignment) throw ApiError.notFound("Assignment not found", "AI_TOOL_ASSIGNMENT_NOT_FOUND");
            return {
                title: c.t(`confirm.respond_to_assignment.${input.response}`, target.where),
                state: { id: assignment.id, status: assignment.status },
            };
        },
        async run(c, input) {
            const schedule = await respondToAssignment(c.church, keyOf(input), input.assignmentId, { response: input.response });
            const assignment = schedule.positions.flatMap((p) => p.assignments).find((a) => a.id === input.assignmentId);
            return done({ status: assignment?.status ?? null });
        },
    }),
    defineTool({
        name: "request_swap",
        description:
            "Asks for a Swap (exchanging one of the person's Assignments with another person's) or a Handover (giving it to someone), as the Swaps screen does.",
        impact: "action",
        input: z.strictObject({ request: grounded, swap: createSwapSchema(v) }),
        available: (c) => can(c.church, "church:swaps") && !!c.church.link,
        async prepare(c, { swap }) {
            const options = await getSwapOptions(c.church, { assignmentId: swap.requesterAssignmentId });
            const target =
                swap.kind === "swap" ? options.swapTargets.find((item) => item.assignmentId === swap.targetAssignmentId) : undefined;
            const recipient =
                swap.kind === "handover"
                    ? options.handoverRecipients.find((item) => item.personId === swap.recipientPersonId)
                    : target?.person;
            const lines = [
                recipient?.name ?? c.t("none"),
                ...[options.assignment, target].flatMap((item) =>
                    item ? [`${item.service.name} · ${day(c, item.service.localDate)} · ${hour(c, item.service.startTime)}`] : [],
                ),
            ];
            return {
                title: c.t(`confirm.request_swap.${swap.kind}`),
                lines,
                state: [options.assignment, options.blocker, options.pendingSwapId, target, recipient],
            };
        },
        run: async (c, input) => done({ swapId: (await createSwap(c.church, input.swap)).id }),
    }),
    ...(
        [
            ["accept_swap", "Accepts a Swap or Handover someone asked of the person.", acceptSwap],
            ["refuse_swap", "Refuses a Swap or Handover someone asked of the person.", refuseSwap],
            ["withdraw_swap", "Withdraws a pending Swap or Handover the person requested.", withdrawSwap],
        ] as const
    ).map(([name, description, respond]) =>
        defineTool({
            name,
            description,
            impact: "action",
            input: z.strictObject({ request: grounded, swapId: id }),
            available: (c) => can(c.church, "church:swaps") && !!c.church.link,
            async prepare(c, input) {
                const swap = await getSwap(c.church, input.swapId);
                const other = name === "withdraw_swap" ? swap.recipient : swap.requester;
                const lines = [swap.requesterAssignment, swap.targetAssignment].flatMap((assignment) =>
                    assignment
                        ? [
                              `${assignment.service.name} · ${day(c, assignment.service.localDate)} · ${hour(c, assignment.service.startTime)}`,
                          ]
                        : [],
                );
                if (other) lines.unshift(other.name);
                return {
                    title: c.t(`confirm.${name}.${swap.kind}`),
                    lines,
                    state: [swap.status, swap.requesterAssignment, swap.targetAssignment],
                };
            },
            run: async (c, input) => done({ status: (await respond(c.church, input.swapId)).status }),
        }),
    ),
];

const monthlySelection = z.array(monthPublishSelectionItemSchema).min(1).max(100);
const schedules: Tool[] = [
    defineTool({
        name: "publish_month",
        description:
            "Publishes all ready Draft Schedules for one Ministry in one month, notifying everyone assigned. Leaves blocked Drafts alone.",
        impact: "action",
        input: z.strictObject({ request: grounded, month, ministryId: id }),
        available: manages,
        async prepare(c, input) {
            const preview = await previewMonthlyPublication(c.church, input);
            return {
                title: c.t("confirm.publish_month", { ministry: preview.ministry.name, month: monthName(c, input.month) }),
                lines: preview.ready.map(
                    ({ service, assignmentCount }) =>
                        `${day(c, service.localDate)} · ${service.name} · ${hour(c, service.startTime)} · ${c.t("monthlyAssignments", { count: assignmentCount })}`,
                ),
                state: preview.ready.map(({ scheduleId, fingerprint }) => ({ scheduleId, fingerprint })),
            };
        },
        async run(c, input, { prepared }) {
            const selection = monthlySelection.safeParse(prepared?.state ?? (await previewMonthlyPublication(c.church, input)).ready);
            if (!selection.success) throw ApiError.conflict("Choose between one and 100 ready Drafts", "AI_MONTH_SELECTION");
            const { published } = await publishMonthSchedules(c.church, { ...input, selection: selection.data });
            if (published.length) c.sentNotification?.();
            return done({ count: published.length });
        },
    }),
    defineTool({
        name: "assign_in_draft",
        description: "Adds a Person to a Position of a Draft Schedule (never a published one), creating the Draft if needed.",
        impact: "action",
        input: key.extend({ positionId: z.string().min(1), personId: id }),
        available: manages,
        prepare: async (c, input) => ({
            ...(await draftTarget(c, input, "confirm.assign_in_draft")),
            lines: [await named(c, getPerson(c.church, input.personId))],
        }),
        async run(c, { serviceId, ministryId, positionId, personId }, { version }) {
            const current = await draftOf(c, { serviceId, ministryId });
            const schedule = await addAssignment(
                c.church,
                { serviceId, ministryId },
                { positionId, personId },
                version ?? current?.updatedAt,
            );
            if (!current.id && schedule.id)
                c.createdDraft?.({ id: schedule.id, serviceId, ministryId, version: schedule.updatedAt.toISOString() });
            return { output: { status: schedule.status, assigned: true } };
        },
    }),
    defineTool({
        name: "unassign_in_draft",
        description: "Removes an Assignment from a Draft Schedule (never a published one).",
        impact: "action",
        input: key.extend({ assignmentId: id }),
        available: manages,
        prepare: (c, input) => draftTarget(c, input, "confirm.unassign_in_draft"),
        async run(c, { serviceId, ministryId, assignmentId }, { version }) {
            const current = await draftOf(c, { serviceId, ministryId });
            await removeAssignment(c.church, { serviceId, ministryId }, assignmentId, version ?? current?.updatedAt);
            return { output: { removed: true } };
        },
    }),
    defineTool({
        name: "auto_fill_drafts",
        description:
            "Proposes (apply false) or fills (apply true) a month's Draft Schedules with Schedule auto-fill, for one Ministry or every one the person manages. Never publishes; reports vacancies left unfilled.",
        impact: "action",
        input: z.strictObject({ request: grounded, month, ministryId: id.optional(), apply: z.boolean() }),
        available: manages,
        async prepare(c, input) {
            const preview = await previewMonthSchedulesAutoFill(c.church, { month: input.month, ministryId: input.ministryId, variant: 0 });
            return {
                title: c.t("autoFillProposal", { month: monthName(c, input.month), count: preview.proposedCount }),
                state: preview.fingerprint,
            };
        },
        async run(c, input, { prepared }) {
            const preview = await previewMonthSchedulesAutoFill(c.church, { month: input.month, ministryId: input.ministryId, variant: 0 });
            const applied = input.apply
                ? await applyMonthSchedulesAutoFill(
                      c.church,
                      {
                          month: input.month,
                          ministryId: input.ministryId,
                          variant: 0,
                          fingerprint: typeof prepared?.state === "string" ? prepared.state : preview.fingerprint,
                      },
                      c.createdDraft,
                  )
                : null;
            const unfilled = preview.unfilled.map((u) => ({
                service: u.service.name,
                date: u.service.localDate,
                ministry: u.ministryName,
                position: u.positionName,
                count: u.count,
                reason: u.reason,
            }));
            const columns = [c.t("column.date"), c.t("column.service"), c.t("column.ministry"), c.t("column.position")];
            return {
                output: {
                    applied: !!applied,
                    draftsChanged: applied?.appliedSchedules.length ?? 0,
                    assignmentsAdded: applied?.addedCount ?? 0,
                    proposed: preview.proposedCount,
                    unfilled,
                    skipped: preview.skippedCount,
                },
                blocks: [
                    {
                        type: "table",
                        title: c.t(applied ? "autoFilled" : "autoFillProposal", {
                            month: monthName(c, input.month),
                            count: applied?.addedCount ?? preview.proposedCount,
                        }),
                        columns: [...columns, c.t("column.person")],
                        rows: preview.proposals.flatMap((g) =>
                            g.assignments.map((a) => [
                                day(c, g.service.localDate),
                                g.service.name,
                                g.ministry.name,
                                a.positionName ?? c.t("none"),
                                a.personName,
                            ]),
                        ),
                    },
                    ...(unfilled.length
                        ? [
                              {
                                  type: "table" as const,
                                  title: c.t("unfilled", { count: preview.unfilledCount }),
                                  columns: [...columns, c.t("column.vacancies")],
                                  rows: unfilled.map((u) => [
                                      day(c, u.date),
                                      u.service,
                                      u.ministry,
                                      u.position ?? c.t("none"),
                                      String(u.count),
                                  ]),
                              },
                          ]
                        : []),
                ],
            };
        },
    }),
    defineTool({
        name: "change_published_schedule",
        description:
            "Adds a Person to a Position of a published Schedule (action add, with positionId and personId) or removes one of its Assignments (action remove, with assignmentId). The people affected are notified.",
        impact: "action",
        input: key.extend({
            action: z.enum(["add", "remove"]),
            positionId: z.string().min(1).optional(),
            personId: id.optional(),
            assignmentId: id.optional(),
        }),
        available: manages,
        async prepare(c, input) {
            const target = await scheduleTarget(c, input);
            const person = input.personId ? [await named(c, getPerson(c.church, input.personId))] : [];
            return {
                title: c.t(`confirm.change_published_schedule.${input.action}`, target.where),
                lines: [...person, ...target.roster],
                state: target.state,
                version: target.version,
            };
        },
        async run(c, input, { version }) {
            if (input.action === "add") {
                if (!input.positionId || !input.personId) throw ApiError.badRequest("positionId and personId", "AI_TOOL_INVALID_INPUT");
                await addAssignment(c.church, keyOf(input), { positionId: input.positionId, personId: input.personId }, version);
            } else {
                if (!input.assignmentId) throw ApiError.badRequest("assignmentId", "AI_TOOL_INVALID_INPUT");
                await removeAssignment(c.church, keyOf(input), input.assignmentId, version);
            }
            return done();
        },
    }),
    defineTool({
        name: "publish_schedule",
        description: "Publishes one Ministry's Draft Schedule at one Service: everyone assigned is notified.",
        impact: "action",
        input: key,
        available: manages,
        async prepare(c, input) {
            const target = await scheduleTarget(c, input);
            return {
                title: c.t("confirm.publish_schedule", target.where),
                lines: target.roster,
                state: target.state,
                version: target.version,
            };
        },
        async run(c, input, { version }) {
            const schedule = await publishSchedule(c.church, keyOf(input), version);
            if (schedule.positions.some((p) => p.assignments.length)) c.sentNotification?.();
            return done({ status: schedule.status });
        },
    }),
    defineTool({
        name: "discard_draft",
        description: "Discards one Ministry's Draft Schedule at one Service (nobody was notified of a Draft).",
        impact: "action",
        input: key,
        available: manages,
        prepare: (c, input) => draftTarget(c, input, "confirm.discard_draft"),
        run: async (c, input, { version }) => (await discardDraft(c.church, keyOf(input), version), done()),
    }),
    defineTool({
        name: "remove_schedule",
        description: "Removes one Ministry's published Schedule at one Service: the people assigned are told it is gone.",
        impact: "action",
        input: key,
        available: manages,
        async prepare(c, input) {
            const target = await scheduleTarget(c, input);
            return {
                title: c.t("confirm.remove_schedule", target.where),
                lines: target.roster,
                state: target.state,
                version: target.version,
            };
        },
        run: async (c, input, { version }) => (await removeSchedule(c.church, keyOf(input), version), done()),
    }),
    defineTool({
        name: "cancel_service",
        description: "Cancels a Service (its Schedules are cancelled and the people assigned told), or reopens a cancelled one.",
        impact: "action",
        input: z.strictObject({ request: grounded, serviceId: id, action: z.enum(["cancel", "reopen"]) }),
        available: managesServices,
        async prepare(c, input) {
            const service = await getService(c.church, input.serviceId);
            return {
                title: c.t(`confirm.cancel_service.${input.action}`, { service: service.name, date: day(c, service.localDate) }),
                lines: [hours(c, service.startTime, service.endTime)],
                state: service.status,
                version: service.updatedAt,
            };
        },
        run: async (c, input, { version }) =>
            done({ status: (await changeServiceStatus(c.church, input.serviceId, input.action, version)).status }),
    }),
    defineTool({
        name: "resend_assignment_notification",
        description: "Sends again the Notification of one Assignment of a published Schedule.",
        impact: "action",
        input: key.extend({ assignmentId: id }),
        available: (c) => can(c.church, "church:resend-notifications"),
        async prepare(c, input) {
            const target = await scheduleTarget(c, input);
            const assignment = target.schedule.positions.flatMap((p) => p.assignments).find((a) => a.id === input.assignmentId);
            return {
                title: c.t("confirm.resend_assignment_notification", target.where),
                lines: [assignment?.person?.name ?? c.t("none")],
                state: assignment ? [assignment.id, assignment.status] : null,
            };
        },
        run: async (c, input) => (
            await resendAssignmentNotification(c.church, keyOf(input), input.assignmentId),
            c.sentNotification?.(),
            done()
        ),
    }),
];

/** A Person's summary target: their name and version. */
async function personTarget(c: ToolContext, personId: string) {
    const person = await getPerson(c.church, personId);
    return { person, version: person.updatedAt };
}
const personChange = updatePersonSchema(v).pick({
    name: true,
    phone: true,
    email: true,
    birthDate: true,
    language: true,
    receiveReminders: true,
    guest: true,
    guestFrom: true,
    churchOffice: true,
});

const people: Tool[] = [
    defineTool({
        name: "send_consent_requests",
        description:
            "Sends Consent requests in bulk: to everyone who still needs one (scope all), or again to everyone whose request has no working link (scope resend).",
        impact: "action",
        input: z.strictObject({ request: grounded, scope: z.enum(["all", "resend"]) }),
        available: managesPeople,
        async prepare(c, input) {
            const recipients = await previewConsentRecipients(c.church, input.scope);
            return {
                title: c.t(`confirm.send_consent_requests.${input.scope}`),
                lines: [c.t("recipients", { count: recipients.count })],
                state: recipients.digest,
            };
        },
        async run(c, input, { prepared }) {
            const send = input.scope === "all" ? requestAllConsent : resendPendingConsent;
            const sent = await send(c.church, typeof prepared?.state === "string" ? prepared.state : undefined);
            if (sent.count) c.sentNotification?.();
            return done({ count: sent.count });
        },
    }),
    defineTool({
        name: "register_person",
        description: "Registers a new Person in the Church, optionally in Ministries and invited to a login.",
        impact: "action",
        input: z.strictObject({
            request: grounded,
            person: registerPersonSchema(v).pick({
                name: true,
                phone: true,
                email: true,
                birthDate: true,
                language: true,
                guest: true,
                guestFrom: true,
                churchOffice: true,
                ministryIds: true,
                invite: true,
            }),
        }),
        available: (c) => can(c.church, "church:register-people"),
        prepare: async (c, input) => ({
            title: c.t("confirm.register_person", { name: input.person.name }),
            lines: changes(c, input.person, ["name", "ministryIds"]),
        }),
        run: async (c, input) => {
            const person = await registerPerson(c.church, input.person);
            if (input.person.invite) c.sentNotification?.();
            return done({ personId: person.id });
        },
    }),
    defineTool({
        name: "update_person",
        description: "Changes a Person's registration details (name, contacts, birth date, language, reminders, guest, church office).",
        impact: "action",
        input: z.strictObject({ request: grounded, personId: id, change: personChange }),
        available: managesPeople,
        async prepare(c, input) {
            const { person, version } = await personTarget(c, input.personId);
            return { title: c.t("confirm.update_person", { name: person.name }), lines: changes(c, input.change), state: version, version };
        },
        run: async (c, input, { version }) => (await updatePerson(c.church, input.personId, input.change, version), done()),
    }),
    defineTool({
        name: "set_person_active",
        description: "Deactivates a Person in the Church (active false; reversible) or reactivates them (active true).",
        impact: "action",
        input: z.strictObject({ request: grounded, personId: id, active: z.boolean() }),
        available: managesPeople,
        async prepare(c, input) {
            const { person, version } = await personTarget(c, input.personId);
            return { title: c.t(`confirm.set_person_active.${input.active}`, { name: person.name }), state: version, version };
        },
        run: async (c, input, { version }) => (await updatePerson(c.church, input.personId, { active: input.active }, version), done()),
    }),
    defineTool({
        name: "set_church_administrator",
        description: "Makes a Person with a login one of the Church's administrators (true), or removes the role (false).",
        impact: "action",
        input: z.strictObject({ request: grounded, personId: id, churchAdministrator: z.boolean() }),
        available: (c) => can(c.church, "church:administrators"),
        async prepare(c, input) {
            const { person, version } = await personTarget(c, input.personId);
            return {
                title: c.t(`confirm.set_church_administrator.${input.churchAdministrator}`, { name: person.name }),
                state: version,
                version,
            };
        },
        run: async (c, input, { version }) => (
            await updatePerson(c.church, input.personId, { churchAdministrator: input.churchAdministrator }, version),
            done()
        ),
    }),
    defineTool({
        name: "remove_person",
        description: "Removes a Person and their data from the Church, permanently. Confirmed in Advenia, where the person types the name.",
        impact: "action",
        input: z.strictObject({ request: grounded, personId: id }),
        available: managesPeople,
        secrets: ["confirmation"],
        async prepare(c, input) {
            const { person, version } = await personTarget(c, input.personId);
            return { title: c.t("confirm.remove_person", { name: person.name }), lines: [c.t("typeName")], state: version };
        },
        run: async (c, input, { secrets }) => (
            await removePerson(c.church, input.personId, { confirmation: secrets.confirmation ?? "" }),
            done()
        ),
    }),
];

const ministries: Tool[] = [
    defineTool({
        name: "create_ministry",
        description: "Creates a Ministry in the Church.",
        impact: "action",
        input: z.strictObject({ request: grounded, ministry: createMinistrySchema(v) }),
        available: (c) => can(c.church, "church:manage-ministries"),
        prepare: async (c, input) => ({
            title: c.t("confirm.create_ministry", { name: input.ministry.name }),
            lines: changes(c, input.ministry, ["name"]),
        }),
        run: async (c, input) => done({ ministryId: (await createMinistry(c.church, input.ministry)).id }),
    }),
    defineTool({
        name: "update_ministry",
        description: "Changes a Ministry: its name, description, icon, colour or the note read with its Notifications.",
        impact: "action",
        input: z.strictObject({ request: grounded, ministryId: id, change: updateMinistrySchema(v) }),
        available: managesMinistries,
        async prepare(c, input) {
            const ministry = await getMinistry(c.church, input.ministryId);
            return {
                title: c.t("confirm.update_ministry", { name: ministry.name }),
                lines: changes(c, input.change),
                state: ministry.updatedAt,
                version: ministry.updatedAt,
            };
        },
        run: async (c, input, { version }) => (await updateMinistry(c.church, input.ministryId, input.change, version), done()),
    }),
    defineTool({
        name: "delete_ministry",
        description: "Deletes a Ministry that no future Service or Schedule needs.",
        impact: "action",
        input: z.strictObject({ request: grounded, ministryId: id }),
        available: (c) => can(c.church, "church:manage-ministries"),
        async prepare(c, input) {
            const ministry = await getMinistry(c.church, input.ministryId);
            return { title: c.t("confirm.delete_ministry", { name: ministry.name }), state: ministry.updatedAt };
        },
        run: async (c, input) => (await deleteMinistry(c.church, input.ministryId), done()),
    }),
    ...(["name_ministry_leader", "remove_ministry_leader", "add_ministry_person", "remove_ministry_person"] as const).map((name) =>
        defineTool({
            name,
            description: {
                name_ministry_leader: "Names a Person one of a Ministry's leaders.",
                remove_ministry_leader: "Ends a Person's leadership of a Ministry.",
                add_ministry_person: "Adds a Person to the people who serve in a Ministry.",
                remove_ministry_person: "Takes a Person out of the people who serve in a Ministry.",
            }[name],
            impact: "action",
            input: z.strictObject({ request: grounded, ministryId: id, personId: id }),
            available: managesMinistries,
            async prepare(c, input) {
                const [ministry, person] = await Promise.all([
                    getMinistry(c.church, input.ministryId),
                    getPerson(c.church, input.personId),
                ]);
                const membership = person.ministries.find((item) => item.id === ministry.id);
                return {
                    title: c.t(`confirm.${name}`, { name: person.name, ministry: ministry.name }),
                    state: [ministry.updatedAt, person.updatedAt, membership],
                };
            },
            async run(c, input) {
                const { ministryId, personId } = input;
                if (name === "name_ministry_leader") await nameMinistryLeader(c.church, ministryId, { personId });
                else if (name === "remove_ministry_leader") await removeMinistryLeader(c.church, ministryId, personId);
                else if (name === "add_ministry_person") await addMinistryPerson(c.church, ministryId, { personId });
                else await removeMinistryPerson(c.church, ministryId, personId);
                return done();
            },
        }),
    ),
    defineTool({
        name: "create_position",
        description: "Creates a Position in a Ministry, with how many people it needs by default.",
        impact: "action",
        input: z.strictObject({ request: grounded, ministryId: id, position: createPositionSchema(v) }),
        available: managesMinistries,
        async prepare(c, input) {
            const ministry = await getMinistry(c.church, input.ministryId);
            return {
                title: c.t("confirm.create_position", { name: input.position.name, ministry: ministry.name }),
                lines: changes(c, input.position, ["name"]),
            };
        },
        run: async (c, input) => done({ positionId: (await createPosition(c.church, input.ministryId, input.position)).id }),
    }),
    ...(["update_position", "archive_position"] as const).map((name) =>
        defineTool({
            name,
            description:
                name === "update_position" ? "Changes a Position's name or default coverage." : "Archives a Position no longer needed.",
            impact: "action",
            input: z.strictObject({
                request: grounded,
                ministryId: id,
                positionId: id,
                change: (name === "update_position" ? updatePositionSchema(v) : z.strictObject({})).optional(),
            }),
            available: managesMinistries,
            async prepare(c, input) {
                const position = await getPosition(c.church, input.ministryId, input.positionId);
                return {
                    title: c.t(`confirm.${name}`, { name: position.name ?? c.t("none") }),
                    lines: changes(c, input.change ?? {}),
                    state: position.updatedAt,
                    version: position.updatedAt,
                };
            },
            async run(c, input, { version }) {
                if (name === "update_position")
                    await updatePosition(c.church, input.ministryId, input.positionId, input.change ?? {}, version);
                else await archivePosition(c.church, input.ministryId, input.positionId, version);
                return done();
            },
        }),
    ),
];

const services: Tool[] = [
    defineTool({
        name: "create_service",
        description: "Creates a Service on the Church's calendar, optionally with the Ministries and Positions it needs.",
        impact: "action",
        input: z.strictObject({ request: grounded, service: createServiceSchema(v) }),
        available: managesServices,
        prepare: async (c, input) => ({
            title: c.t("confirm.create_service", { service: input.service.name, date: day(c, input.service.localDate) }),
            lines: [hours(c, input.service.startTime, input.service.endTime)],
        }),
        run: async (c, input) => done({ serviceId: (await createService(c.church, input.service)).id }),
    }),
    defineTool({
        name: "update_service",
        description: "Changes a Service: its name, date, hours or the Ministries and Positions it needs.",
        impact: "action",
        input: z.strictObject({ request: grounded, serviceId: id, change: updateServiceSchema(v) }),
        available: managesServices,
        async prepare(c, input) {
            const service = await getService(c.church, input.serviceId);
            return {
                title: c.t("confirm.update_service", { service: service.name, date: day(c, service.localDate) }),
                lines: changes(c, input.change),
                state: service.updatedAt,
                version: service.updatedAt,
            };
        },
        run: async (c, input, { version }) => (await updateService(c.church, input.serviceId, input.change, version), done()),
    }),
    defineTool({
        name: "delete_service",
        description: "Deletes a Service from the calendar.",
        impact: "action",
        input: z.strictObject({ request: grounded, serviceId: id }),
        available: managesServices,
        async prepare(c, input) {
            const service = await getService(c.church, input.serviceId);
            return {
                title: c.t("confirm.delete_service", { service: service.name, date: day(c, service.localDate) }),
                lines: [`${hour(c, service.startTime)}`],
                state: service.updatedAt,
                version: service.updatedAt,
            };
        },
        run: async (c, input, { version }) => (await deleteService(c.church, input.serviceId, version), done()),
    }),
];

const church: Tool[] = [
    defineTool({
        name: "update_church_settings",
        description:
            "Changes the Church's settings: name, country, time zone, language, Consent requirement, retention, confirmation deadline, reminders (and, for the Instance administrator, whether it is active).",
        impact: "action",
        input: z.strictObject({
            request: grounded,
            change: updateChurchSchema(v).pick({
                name: true,
                country: true,
                timeZone: true,
                defaultLanguage: true,
                requireConsent: true,
                retentionMonths: true,
                confirmationDeadlineDays: true,
                reminderDays: true,
                active: true,
            }),
        }),
        available: (c) => can(c.church, "church:settings"),
        prepare: async (c, input) => ({
            title: c.t("confirm.update_church_settings", { church: c.church.church.name }),
            lines: changes(c, input.change),
            state: c.church.church.updatedAt,
            version: c.church.church.updatedAt,
        }),
        run: async (c, input, { version }) => (await updateChurch(c.actor, c.church.church.id, input.change, version), done()),
    }),
    defineTool({
        name: "export_church",
        description:
            "Prepares the Church's encrypted export file. Confirmed in Advenia, where the person reads what is exported and sets the file's password (never in the conversation).",
        impact: "action",
        input: z.strictObject({ request: grounded }),
        available: (c) => can(c.church, "church:export"),
        secrets: ["password"],
        async prepare(c) {
            const contents = await getChurchExportContents(c.church);
            return {
                title: c.t("confirm.export_church", { church: c.church.church.name }),
                lines: [
                    contents.warning,
                    c.t("exported", { count: contents.exported.length }),
                    ...contents.exported.map((item) => item.text),
                    c.t("notExported", { count: contents.notExported.length }),
                    ...contents.notExported.map((item) => item.text),
                ],
                state: c.church.church.updatedAt,
            };
        },
        async run(c, _input, { secrets, acknowledged }) {
            const started = await requestChurchExport(c.church, { acknowledged: acknowledged === true, password: secrets.password ?? "" });
            return done({ exportId: started.id });
        },
    }),
];

const instance: Tool[] = [
    defineTool({
        name: "update_instance_limits",
        description: "Changes this Instance's limits for messages, voice transcriptions and concurrent assistant tasks.",
        impact: "action",
        input: z.strictObject({
            request: grounded,
            change: safeguards
                .pick({ messagesPerMinute: true, transcriptionsPerMinute: true, concurrentTasks: true })
                .partial()
                .strict()
                .refine((change) => Object.keys(change).length > 0),
        }),
        available: (c) => can(c.actor, "instance:manage-ai"),
        async prepare(c, { change }) {
            const settings = await getAI(c.actor);
            return { title: c.operationLabel("update_instance_limits"), lines: changes(c, change), version: settings.updatedAt };
        },
        async run(c, { change }, { version }) {
            await changeAI(c.actor, { op: "configure", safeguards: change }, version);
            return done();
        },
    }),
    ...(
        [
            ["toggle_meta", "Meta", getMetaSettings, updateMetaSettings],
            ["toggle_evolution", "EvolutionAPI", getEvolutionSettings, updateEvolutionSettings],
        ] as const
    ).map(([name, provider, get, update]) =>
        defineTool({
            name,
            description: `Enables or disables the configured ${provider} WhatsApp provider on the Instance. Never accepts credentials.`,
            impact: "action",
            input: z.strictObject({ request: grounded, enabled: z.boolean() }),
            available: (c) => can(c.actor, "instance:manage-whatsapp"),
            async prepare(c, { enabled }) {
                const settings = await get(c.actor);
                return { title: c.operationLabel(name), lines: changes(c, { enabled }), version: settings.updatedAt };
            },
            async run(c, { enabled }, { version }) {
                await update(c.actor, { enabled }, version);
                return done();
            },
        }),
    ),
    defineTool({
        name: "create_church",
        description: "Creates a Church on this Instance and invites its first administrator.",
        impact: "action",
        input: z.strictObject({ request: grounded, church: createChurchSchema(v) }),
        available: (c) => can(c.actor, "churches:manage"),
        prepare: async (c, input) => ({
            title: c.t("confirm.create_church", { church: input.church.name }),
            lines: changes(c, input.church, ["name", "defaultMinistries"]),
        }),
        run: async (c, input) => done({ churchId: (await createChurch(c.actor, input.church)).id }),
    }),
    defineTool({
        name: "delete_church",
        description: "Deletes a Church from this Instance, permanently. Confirmed in Advenia, where the person types its name.",
        impact: "action",
        input: z.strictObject({ request: grounded, churchId: id }),
        available: (c) => can(c.actor, "churches:manage"),
        secrets: ["confirmation"],
        async prepare(c, input) {
            const target = await getChurch(c.actor, input.churchId);
            return { title: c.t("confirm.delete_church", { church: target.name }), lines: [c.t("typeName")], state: target.updatedAt };
        },
        run: async (c, input, { secrets }) => (await deleteChurch(c.actor, input.churchId, { name: secrets.confirmation ?? "" }), done()),
    }),
];

export const actions: Tool[] = [...personal, ...schedules, ...people, ...ministries, ...services, ...church, ...instance];
