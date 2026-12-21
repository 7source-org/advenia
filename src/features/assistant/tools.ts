import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import type { ToolCall, ToolSpec } from "./gateway";
import { getChurchHome } from "@/features/home/service";
import { getInstance } from "@/features/instance/service";
import { listMinistries } from "@/features/ministries/service";
import { getPerson, listPersons } from "@/features/persons/service";
import { listPositions } from "@/features/positions/service";
import { participationReport } from "@/features/reports/service";
import { getSchedule, listMyAssignments, listSchedules } from "@/features/schedules/service";
import { getMonthlySchedule, getUnifiedSchedule } from "@/features/schedules/notice-board";
import { listServices } from "@/features/services/service";
import { listSwaps } from "@/features/swaps/service";
import { listChurchUnavailabilities, listMyUnavailabilities } from "@/features/unavailability/service";
import type { SheetPosition } from "@/features/schedules/schemas";
import { actions } from "./actions";
import { officialGuides } from "./guides-tool";
import { toolOutputCap, truncateOutput } from "./budget";
import { data } from "./framing";
import { normalize } from "./screening";
import type { Block } from "./schemas";
import {
    changes,
    day,
    defineTool,
    hour,
    hours,
    id,
    manages,
    month,
    monthName,
    operationOf,
    page,
    thisMonth,
    unavailabilityTable,
    type Tool,
    type ToolContext,
    type UnavailabilityPeriod,
} from "./toolkit";

// The assistant's tools: existing Advenia services called with the Person's own Actor and Church context, so their
// authorization, validation, locks, Notifications and audit apply as on any screen. The set is computed for every turn
// from the Person's current standing and the Church's confirmation policies: a tool they may not use, or one the Church
// disabled, is neither offered nor run. An action runs at once only when the Church lets it (`auto`); otherwise it is
// proposed for the Person's approval. What reaches the model is minimal (ids as references, no contacts or photos);
// rich results are built here, in the Person's language.

export type { Tool, ToolContext } from "./toolkit";

/** The downloads of one authorized `/api/v1` file route, one per format it serves. */
const downloads = (c: ToolContext, title: string, href: string): Block => ({
    type: "download",
    title,
    files: (["pdf", "xlsx", "csv"] as const).map((format) => ({ label: c.t(`format.${format}`), format, href })),
});
/** What the model reads of an Unavailability: its period, never its reason. */
const period = ({ id, kind, startDate, endDate, weekday, startTime, endTime }: UnavailabilityPeriod & { id: string }) => ({
    id,
    kind,
    startDate,
    endDate,
    weekday,
    startTime,
    endTime,
});

/** A read approved after the model turn must still present its result in the conversation. */
function rosterBlock(c: ToolContext, title: string, groups: { label: string; positions: SheetPosition[] }[], column: string): Block {
    return {
        type: "table",
        title,
        columns: [column, c.t("column.position"), c.t("column.person"), c.t("column.vacancies")],
        rows: groups.flatMap(({ label, positions }) =>
            positions.map((position) => [
                label,
                position.name ?? c.t("none"),
                position.people.map((p) => p.person?.name ?? c.t("none")).join(", ") || c.t("none"),
                c.format.number(position.vacancies),
            ]),
        ),
    };
}

const tools: Tool[] = [
    defineTool({
        name: "my_assignments",
        description:
            "The person's own upcoming Assignments in this Church, with what each awaits from them and its Conflicts (unavailable: an Unavailability of theirs; assigned: another Assignment at the same time).",
        impact: "read",
        input: z.strictObject({}),
        available: (c) => can(c.church, "church:schedules") && !!c.church.link,
        async run(c) {
            const { data: rows } = await listMyAssignments(c.church, page, { skipSideEffects: true });
            return {
                output: rows.map((a) => ({
                    assignmentId: a.id,
                    service: a.service.name,
                    date: a.service.localDate,
                    start: a.service.startTime,
                    ministry: a.ministry.name,
                    position: a.positionName,
                    status: a.status,
                    needsResponse: a.needsResponse,
                    conflicts: a.conflicts.map((conflict) => conflict.kind),
                })),
                blocks: [
                    {
                        type: "calendar",
                        title: c.t("myAssignments"),
                        month: rows[0]?.service.localDate.slice(0, 7) ?? thisMonth(c),
                        events: rows.map((a) => ({
                            date: a.service.localDate,
                            time: hour(c, a.service.startTime),
                            label: a.service.name,
                            detail: [a.ministry.name, a.positionName, c.t(`status.${a.status}`)].filter(Boolean).join(" · "),
                        })),
                    },
                ],
            };
        },
    }),
    defineTool({
        name: "schedules",
        description:
            "The Schedules of a month: each Service with its Ministries' Schedule status (draft or published) and, for Ministries the person manages, how many Conflicts it has.",
        impact: "read",
        input: z.strictObject({ month: month.optional(), ministryId: id.optional() }),
        available: (c) => can(c.church, "church:schedules"),
        async run(c, input) {
            const result = await listSchedules(c.church, {
                month: input.month ?? thisMonth(c),
                ministryId: input.ministryId,
                page: 1,
                pageSize: 100,
            });
            const rows = result.data.flatMap(({ service, ministries }) =>
                ministries.map((m) => ({
                    serviceId: service.id,
                    service: service.name,
                    date: service.localDate,
                    ministryId: m.ministryId,
                    ministry: m.name,
                    status: m.status,
                    conflicts: m.conflictCount,
                })),
            );
            return {
                output: { month: result.month, schedules: rows },
                blocks: [
                    {
                        type: "table",
                        title: c.t("schedules", { month: monthName(c, result.month) }),
                        columns: [c.t("column.date"), c.t("column.service"), c.t("column.ministry"), c.t("column.status")],
                        rows: rows.map((r) => [day(c, r.date), r.service, r.ministry, c.t(`status.${r.status}`)]),
                    },
                ],
            };
        },
    }),
    defineTool({
        name: "schedule",
        description: "One Ministry's Schedule at one Service: its Positions, who is assigned and the vacancies.",
        impact: "read",
        input: z.strictObject({ serviceId: id, ministryId: id }),
        available: (c) => can(c.church, "church:schedules") || manages(c),
        async run(c, key) {
            const schedule = await getSchedule(c.church, key);
            const positions = schedule.positions.map((p) => ({
                positionId: p.positionId,
                position: p.name,
                assigned: p.assignments.map((a) => ({
                    personId: a.person?.personId ?? null,
                    name: a.person?.name ?? null,
                    status: a.status,
                })),
                vacancies: p.vacancies,
            }));
            return {
                output: {
                    status: schedule.status,
                    service: schedule.service.name,
                    date: schedule.service.localDate,
                    ministry: schedule.ministry.name,
                    positions,
                },
                blocks: [
                    {
                        type: "table",
                        title: `${schedule.ministry.name} · ${schedule.service.name} · ${day(c, schedule.service.localDate)}`,
                        columns: [c.t("column.position"), c.t("column.person"), c.t("column.status")],
                        rows: schedule.positions.flatMap((p) => [
                            ...p.assignments.map((a) => [p.name ?? c.t("none"), a.person?.name ?? c.t("none"), c.t(`status.${a.status}`)]),
                            ...Array.from({ length: p.vacancies }, () => [p.name ?? c.t("none"), c.t("none"), c.t("vacant")]),
                        ]),
                    },
                ],
            };
        },
    }),
    defineTool({
        name: "service_schedule",
        description: "The Unified Schedule of one Service: every Ministry's published roster at it.",
        impact: "read",
        input: z.strictObject({ serviceId: id }),
        available: (c) => can(c.church, "church:schedules"),
        async run(c, input) {
            const sheet = await getUnifiedSchedule(c.church, input.serviceId);
            return {
                output: minimize(sheet),
                blocks: [
                    rosterBlock(
                        c,
                        sheet.service.name,
                        sheet.ministries.map((m) => ({ label: m.name, positions: m.positions })),
                        c.t("column.ministry"),
                    ),
                ],
            };
        },
    }),
    defineTool({
        name: "monthly_schedule",
        description: "One Ministry's Monthly Schedule: its published rosters across a month's Services.",
        impact: "read",
        input: z.strictObject({ month: month.optional(), ministryId: id }),
        available: (c) => can(c.church, "church:schedules"),
        async run(c, input) {
            const sheet = await getMonthlySchedule(c.church, { month: input.month ?? thisMonth(c), ministryId: input.ministryId });
            return {
                output: minimize(sheet),
                blocks: [
                    rosterBlock(
                        c,
                        sheet.ministry.name,
                        sheet.services.map(({ service, positions }) => ({
                            label: `${day(c, service.localDate)} · ${service.name}`,
                            positions,
                        })),
                        c.t("column.service"),
                    ),
                ],
            };
        },
    }),
    defineTool({
        name: "services",
        description: "The Church's calendar: its Services in a month, with their dates, hours and status.",
        impact: "read",
        input: z.strictObject({ month: month.optional() }),
        available: (c) => can(c.church, "church:services"),
        async run(c, input) {
            const result = await listServices(c.church, { month: input.month ?? thisMonth(c), page: 1, pageSize: 100 });
            const services = result.data.map((s) => ({
                serviceId: s.id,
                name: s.name,
                date: s.localDate,
                start: s.startTime,
                end: s.endTime,
                status: s.status,
            }));
            return {
                output: { month: result.month, services },
                blocks: [
                    {
                        type: "calendar",
                        title: c.t("services", { month: monthName(c, result.month) }),
                        month: result.month,
                        events: services.map((s) => ({
                            date: s.date,
                            time: hour(c, s.start),
                            label: s.name,
                            detail: hours(c, s.start, s.end),
                        })),
                    },
                ],
            };
        },
    }),
    defineTool({
        name: "ministries",
        description: "The Church's Ministries, optionally filtered by name.",
        impact: "read",
        input: z.strictObject({ search: z.string().min(1).max(100).optional() }),
        available: (c) => can(c.church, "church:ministries"),
        async run(c, input) {
            const { data: rows } = await listMinistries(c.church, { ...page, pageSize: 100, search: input.search });
            return {
                output: rows.map((m) => ({ ministryId: m.id, name: m.name })),
                blocks: [{ type: "list", title: c.t("ministries"), items: rows.map((m) => ({ label: m.name })) }],
            };
        },
    }),
    defineTool({
        name: "positions",
        description: "The Positions of one Ministry.",
        impact: "read",
        input: z.strictObject({ ministryId: id }),
        available: (c) => can(c.church, "church:ministries"),
        async run(c, input) {
            const { data: rows } = await listPositions(c.church, input.ministryId, { ...page, pageSize: 100, sort: "name:asc" });
            return {
                output: minimize(rows),
                blocks: [
                    { type: "list", title: c.operationLabel("positions"), items: rows.map((row) => ({ label: row.name ?? c.t("none") })) },
                ],
            };
        },
    }),
    defineTool({
        name: "my_unavailability",
        description: "The person's own recorded Unavailabilities (periods they cannot serve).",
        impact: "read",
        input: z.strictObject({}),
        available: () => true,
        async run(c) {
            const { data: rows } = await listMyUnavailabilities(c.actor, page);
            return {
                output: rows.map(period),
                blocks: [unavailabilityTable(c, c.t("myUnavailability"), rows)],
            };
        },
    }),
    defineTool({
        name: "person_unavailability",
        description: "Another Person's Unavailabilities in this Church, as far as the person may see them.",
        impact: "read",
        input: z.strictObject({ personId: id }),
        available: (c) => can(c.church, "church:unavailability"),
        async run(c, input) {
            const { data: rows } = await listChurchUnavailabilities(c.church, input.personId, page);
            return {
                output: rows.map(period),
                blocks: [unavailabilityTable(c, c.t("unavailability"), rows)],
            };
        },
    }),
    defineTool({
        name: "swaps",
        description: "Swaps and Handovers: the person's own, or (for those who oversee them) a Ministry's or the Church's.",
        impact: "read",
        input: z.strictObject({
            status: z.enum(["all", "pending"]).default("pending"),
            scope: z.enum(["mine", "ministry", "church"]).default("mine"),
            ministryId: id.optional(),
        }),
        available: (c) => can(c.church, "church:swaps"),
        async run(c, input) {
            const swaps = await listSwaps(c.church, { ...page, status: input.status, scope: input.scope, ministryId: input.ministryId });
            return {
                output: minimize(swaps),
                blocks: [
                    {
                        type: "list",
                        title: c.operationLabel("swaps"),
                        items: swaps.data.map((row) => ({
                            label: `${row.ministry.name} · ${row.requesterAssignment.service.name} · ${day(c, row.requesterAssignment.service.localDate)}`,
                            detail: c.t(`swapStatus.${row.status}`),
                        })),
                    },
                ],
            };
        },
    }),
    defineTool({
        name: "church_attention",
        description: "What needs attention in the Church now: coverage gaps, pending responses and Swaps, as its Home shows them.",
        impact: "read",
        input: z.strictObject({}),
        available: (c) => can(c.church, "church:view"),
        async run(c) {
            const home = await getChurchHome(c.church);
            return {
                output: minimize(home),
                blocks: [
                    {
                        type: "list",
                        title: c.operationLabel("church_attention"),
                        items: [
                            { label: c.church.church.name, href: `/${c.church.church.slug}` },
                            ...(home.ministryAttention ?? []).map((m) => ({
                                label: m.ministry.name,
                                detail: `${c.t("column.vacancies")}: ${c.format.number(m.vacantPositions.reduce((total, position) => total + position.remainingVacancies, 0))}`,
                            })),
                        ],
                    },
                ],
            };
        },
    }),
    defineTool({
        name: "people",
        description: "People of the Church by name, as far as the person may see them. Returns names and ids only.",
        impact: "read",
        input: z.strictObject({ search: z.string().min(1).max(100).optional(), ministryId: id.optional() }),
        available: (c) => can(c.church, "church:people"),
        async run(c, input) {
            const { data: rows } = await listPersons(c.church, {
                ...page,
                search: input.search,
                ministryId: input.ministryId,
                filter: "active",
                sort: "name:asc",
            });
            return {
                output: rows.map((p) => ({ personId: p.id, name: p.name, churchOffice: p.churchOffice })),
                blocks: [
                    {
                        type: "list",
                        title: c.t("people"),
                        items: rows.map((p) => personItem(c, p)),
                    },
                ],
            };
        },
    }),
    defineTool({
        name: "person",
        description: "One Person of the Church: name and church office, with a link to their page (contacts stay there).",
        impact: "read",
        input: z.strictObject({ personId: id }),
        available: (c) => can(c.church, "church:people"),
        async run(c, input) {
            const person = await getPerson(c.church, input.personId);
            return {
                output: minimize({
                    personId: person.id,
                    name: person.name,
                    churchOffice: person.churchOffice,
                    active: person.active,
                    guest: person.guest,
                }),
                blocks: [{ type: "list", title: c.t("people"), items: [personItem(c, person)] }],
            };
        },
    }),
    defineTool({
        name: "church_settings",
        description: "The Church's settings that anyone in it may know: name, time zone, language and country.",
        impact: "read",
        input: z.strictObject({}),
        available: (c) => can(c.church, "church:view"),
        run: async (c) => {
            const { name, timeZone, defaultLanguage, country, active } = c.church.church;
            const output = { name, timeZone, defaultLanguage, country, active };
            return {
                output,
                blocks: [
                    { type: "list", title: c.operationLabel("church_settings"), items: changes(c, output).map((label) => ({ label })) },
                ],
            };
        },
    }),
    defineTool({
        name: "instance_settings",
        description: "This Advenia Instance's public settings: its name, version and defaults.",
        impact: "read",
        input: z.strictObject({}),
        available: () => true,
        async run(c) {
            const instance = getInstance();
            return {
                output: minimize(instance),
                blocks: [
                    {
                        type: "list",
                        title: c.operationLabel("instance_settings"),
                        items: [{ label: instance.name, detail: instance.version }],
                    },
                ],
            };
        },
    }),
    defineTool({
        name: "participation_report",
        description: "The Participation Report for a period: how often each person served, with downloads of the Report.",
        impact: "read",
        input: z.strictObject({ from: z.iso.date(), to: z.iso.date(), ministryId: id.optional() }),
        available: (c) => can(c.church, "church:reports"),
        async run(c, input) {
            const query = {
                from: input.from,
                to: input.to,
                ministryId: input.ministryId ? [input.ministryId] : [],
                includeGuests: true,
                sort: "name:asc" as const,
            };
            const report = await participationReport(c.church, query);
            const named = report.rows.filter((r) => r.person);
            const search = new URLSearchParams({
                from: input.from,
                to: input.to,
                ...(input.ministryId ? { ministryId: input.ministryId } : {}),
            });
            const href = `/api/v1/churches/${c.church.church.id}/reports/participation?${search}`;
            return {
                output: { from: input.from, to: input.to, totals: report.totals, people: named.length },
                blocks: [
                    {
                        type: "chart",
                        title: c.t("participation", { from: day(c, input.from), to: day(c, input.to) }),
                        unit: c.t("served"),
                        bars: named.slice(0, 20).map((r) => ({ label: r.person!.name, value: r.served })),
                    },
                    downloads(c, c.t("participationFiles"), href),
                ],
            };
        },
    }),
    defineTool({
        name: "my_assignment_history",
        description: "Offers the person a download of their own Assignment history across their Churches.",
        impact: "read",
        input: z.strictObject({}),
        available: () => true,
        run: async (c) => ({
            output: { offered: true },
            blocks: [downloads(c, c.t("history"), "/api/v1/me/assignment-history")],
        }),
    }),
];

/**
 * A Person in a reply: name, office and a link to their page. Contacts stay on that page, shown to whoever may see
 * them there, and are never copied into a stored reply.
 */
function personItem(c: ToolContext, person: { id: string; name: string; churchOffice: string | null }) {
    return {
        label: person.name,
        detail: person.churchOffice ?? undefined,
        href: `/${c.church.church.slug}/people/${person.id}`,
    };
}

// Fields a model never needs to answer: contacts, pictures and private details stay in Advenia.
const withheld = new Set([
    "email",
    "phone",
    "photo",
    "avatar",
    "image",
    "birthDate",
    "guardian",
    "guardians",
    "address",
    "notes",
    "note",
    "reason",
]);
/** A service result without personal details, references (ids) kept. */
export function minimize(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(minimize);
    if (value instanceof Date) return value.toISOString();
    if (value && typeof value === "object")
        return Object.fromEntries(
            Object.entries(value)
                .filter(([key]) => !withheld.has(key))
                .map(([key, v]) => [key, minimize(v)]),
        );
    return value;
}

const every: Tool[] = [
    ...[...tools, officialGuides].map((tool) => ({
        ...tool,
        prepare: async (c: ToolContext, input: never) => ({ title: c.operationLabel(operationOf(tool)), state: input }),
    })),
    ...actions,
];

/** The tools the Person may use in this turn: what their standing allows and the Church has not disabled. */
export function toolsFor(context: ToolContext) {
    return every.filter((tool) => context.mode(operationOf(tool)) !== "disabled" && tool.available(context));
}
/** A tool by name, whoever may use it (what a confirmation runs, its availability checked again). */
export const toolNamed = (name: string) => every.find((tool) => tool.name === name);

/** A JSON schema as a model needs it: a format says enough without its pattern, and the dialect goes without saying. */
function compact(schema: unknown): unknown {
    if (Array.isArray(schema)) return schema.map(compact);
    if (!schema || typeof schema !== "object") return schema;
    const entries = Object.entries(schema).filter(([key]) => key !== "$schema" && !(key === "pattern" && "format" in schema));
    return Object.fromEntries(entries.map(([key, value]) => [key, compact(value)]));
}

export function specsOf(available: Tool[]): ToolSpec[] {
    return available.map(({ name, description, input }) => ({
        name,
        description,
        parameters: compact(z.toJSONSchema(input, { io: "input", unrepresentable: "any" })) as Record<string, unknown>,
    }));
}

/** What a model may be offered, fullest first: every tool, or only the reads when its window cannot hold them all. */
export const toolTiers = (tools: Tool[]) => [tools, tools.filter((tool) => tool.impact === "read")];

const words = (text: string) => normalize(text).match(/[\p{L}\p{N}]+/gu) ?? [];
/** The least share of the Person's message an action's quote must be. */
const groundingShare = 0.6;
/**
 * Whether an action's quote is the Person's own request: at least three of their words, in order, making up most of
 * what they wrote. A fragment ("What Services") never grounds an action, nor does anything a tool read.
 */
export function grounds(quote: string, request: string) {
    const quoted = words(quote);
    const asked = words(request);
    if (quoted.length < 3 || quoted.length < Math.ceil(asked.length * groundingShare)) return false;
    return ` ${asked.join(" ")} `.includes(` ${quoted.join(" ")} `);
}

/** Untrusted data for the model, cut first so the frame always closes, with Advenia's cut marker outside it. */
export function framed(output: unknown, window: number) {
    const text = truncateOutput(data(JSON.stringify(output)), toolOutputCap(window));
    const cut = text.lastIndexOf("\n[…truncated:");
    return cut < 0 ? `<data>${text}</data>` : `<data>${text.slice(0, cut)}</data>${text.slice(cut)}`;
}

export type ToolRun = { output: string; blocks: Block[]; impact: Tool["impact"] | null; ok: boolean };

/**
 * Runs one tool call for the Person: only a tool offered this turn, with valid input, and an action only when its
 * quoted request is the Person's own words. What returns to the model is data, framed and cut to fit its window.
 */
export async function runTool(context: ToolContext, available: Tool[], call: ToolCall, window: number): Promise<ToolRun> {
    const tool = available.find((t) => t.name === call.name);
    const answer = (output: unknown, ok: boolean, blocks: Block[] = []): ToolRun => ({
        output: framed(output, window),
        blocks,
        impact: tool?.impact ?? null,
        ok,
    });
    if (!tool) return answer({ error: "AI_TOOL_UNAVAILABLE", message: "This tool is not available to this person." }, false);
    const input = tool.input.safeParse(call.input);
    if (!input.success) return answer({ error: "AI_TOOL_INVALID_INPUT", issues: z.flattenError(input.error).fieldErrors }, false);
    const { request, ...rest } = input.data as { request?: unknown };
    if (tool.impact === "action") {
        if (!grounds(String(request ?? ""), context.request))
            return answer(
                { error: "AI_TOOL_NOT_REQUESTED", message: "The person did not ask for this action in their message. Ask them instead." },
                false,
            );
    }
    const mode = context.mode(operationOf(tool));
    // An action the Church confirms is proposed, never run: the Person approves it, in the conversation or in Advenia.
    if (mode === "conversation" || mode === "authenticated" || tool.secrets?.length) {
        if (!context.propose) return answer({ error: "AI_CONFIRMATION_UNAVAILABLE" }, false);
        try {
            const { output, blocks = [] } = await context.propose(tool, rest, mode === "conversation" ? "conversation" : "authenticated");
            return answer(output, true, blocks);
        } catch (error) {
            if (!(error instanceof ApiError)) throw error;
            return answer({ error: error.code, status: error.status, message: error.message }, false);
        }
    }
    try {
        const { output, blocks = [] } = await tool.run(context, (tool.impact === "action" ? rest : input.data) as never, { secrets: {} });
        return answer(output, true, blocks);
    } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        return answer({ error: error.code, status: error.status, message: error.message }, false);
    }
}
