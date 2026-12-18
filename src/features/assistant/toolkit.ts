import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import type { createFormatter, useTranslations } from "next-intl";
import type { Actor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import type { Locale } from "@/i18n/config";
import type { ChurchContext } from "@/features/churches/service";
import type { ApprovalMode, ConfirmationMode, OperationName } from "./operations";
import type { Block } from "./schemas";

// What every assistant tool is made of, shared by the reads (`tools.ts`) and the actions (`actions.ts`).

export type ToolContext = {
    actor: Actor;
    church: ChurchContext;
    locale: Locale;
    timeZone: string;
    /** What the Person asked in this turn, as screening let it through: what grounds an action */
    request: string;
    /** The `AssistantBlocks` texts in the Person's language */
    t: (key: string, values?: Record<string, string | number>) => string;
    format: ReturnType<typeof createFormatter>;
    /** How the Church confirms each operation now */
    operationLabel: (name: OperationName) => string;
    mode: (operation: OperationName) => ConfirmationMode;
    /** Proposes an action for the Person's approval (a turn in a conversation only) */
    sentNotification?: () => void;
    createdDraft?: (draft: DraftReceipt) => void;
    propose?: (tool: Tool, input: unknown, mode: ApprovalMode) => Promise<Outcome>;
};
export type DraftReceipt = { id: string; serviceId: string; ministryId: string; version: string };
export type ToolReceipt = { drafts: DraftReceipt[]; sent: boolean };
/** Kept privately for task reconciliation, never in tool results or a confirmation response. */
export function captureReceipt(context: ToolContext) {
    const receipt: ToolReceipt = { drafts: [], sent: false };
    context.createdDraft = (draft) => receipt.drafts.push(draft);
    context.sentNotification = () => {
        receipt.sent = true;
    };
    return receipt;
}
export type Outcome = { output: unknown; blocks?: Block[] };
/** The secrets an action's secure form collects: never in the conversation, never seen by a model */
export type Secrets = Partial<Record<"password" | "confirmation", string>>;
/** What an action will do, as its confirmation shows it, and the state of its target now. */
export type Prepared = {
    /** The summary in the Person's language */
    title: string;
    lines?: string[];
    /** The target's state that, changed, invalidates the confirmation (its hash is the fingerprint) */
    state?: unknown;
    /** The target's version the action expects (sent to the service, which refuses a newer one) */
    version?: Date;
};
type Approval = { acknowledged?: boolean; version?: Date; secrets: Secrets; prepared?: Prepared };
export type Tool = {
    name: string;
    description: string;
    input: z.ZodType;
    /** `read` answers; `action` changes something, only when the Person asked for it, as the Church confirms it */
    impact: "read" | "action";
    available: (context: ToolContext) => boolean;
    /** An action's summary and target state, read again before it runs */
    prepare?: (context: ToolContext, input: never) => Promise<Prepared>;
    secrets?: readonly (keyof Secrets)[];
    run: (context: ToolContext, input: never, approved: Approval) => Promise<Outcome>;
};
type Defined<S extends z.ZodType> = Omit<Tool, "input" | "run" | "prepare"> & {
    input: S;
    prepare?: (c: ToolContext, i: z.infer<S>) => Promise<Prepared>;
    run: (c: ToolContext, i: z.infer<S>, approved: Approval) => Promise<Outcome>;
};
export const defineTool = <S extends z.ZodType>(tool: Defined<S>) => tool as unknown as Tool;
/** The policy key is the tool name. */
export const operationOf = (tool: Pick<Tool, "name" | "impact">) => tool.name as OperationName;

export const month = z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .describe("A month, YYYY-MM");
export const id = z.uuid();
/** Every action quotes the Person's own words asking for it: what grounds it in their request, never in data read. */
export const grounded = z.string().min(1).describe("The person's message asking for this, copied verbatim");
export const page = { page: 1, pageSize: 50 } as const;
/**
 * Validation messages for the services' own input schemas: the key names, read by the model only (the Person reads
 * the assistant's answer in their language).
 */
export const validation = ((key: string) => key) as unknown as ReturnType<typeof useTranslations<"Validation">>;

export const today = (c: ToolContext) => Temporal.Now.plainDateISO(c.church.church.timeZone);
export const thisMonth = (c: ToolContext) => today(c).toPlainYearMonth().toString();
export const day = (c: ToolContext, date: string) =>
    c.format.dateTime(new Date(`${date}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
export const manages = (c: ToolContext) => can(c.church, "church:manage-schedules");
/** A month written out in the Person's language ("December 2028"). */
export const monthName = (c: ToolContext, value: string) =>
    c.format.dateTime(new Date(`${value}-15T12:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" });
/** A local time of day ("HH:MM") as the Person's language writes it. */
export const hour = (c: ToolContext, value: string) =>
    c.format.dateTime(new Date(`1970-01-01T${value}:00Z`), { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
export const hours = (c: ToolContext, start: string, end: string) => `${hour(c, start)}–${hour(c, end)}`;
/** A value in a confirmation's summary, as the Person reads it. */
export function shown(c: ToolContext, value: unknown): string {
    if (value === null || value === undefined || value === "") return c.t("none");
    if (typeof value === "boolean") return c.t(value ? "yes" : "no");
    if (Array.isArray(value)) return value.length ? value.map((v) => shown(c, v)).join(", ") : c.t("none");
    if (typeof value === "object") return c.t("details");
    if (typeof value === "number") return c.format.number(value);
    return String(value);
}
/** The fields an action changes, one line each ("Name: Sound"), with field names in the Person's language. */
export function changes(c: ToolContext, values: Record<string, unknown>, skip: readonly string[] = []) {
    return Object.entries(values)
        .filter(([key, value]) => value !== undefined && !skip.includes(key))
        .map(([key, value]) => {
            const formatted =
                typeof value === "string" && ["localDate", "birthDate"].includes(key)
                    ? day(c, value)
                    : typeof value === "string" && ["startTime", "endTime"].includes(key)
                      ? hour(c, value)
                      : shown(c, value);
            return `${c.t(`field.${key}`)}: ${formatted}`;
        });
}

export type UnavailabilityPeriod = {
    startDate: string;
    endDate: string | null;
    kind: string;
    weekday: number | null;
    startTime: string | null;
    endTime: string | null;
};

export function unavailabilityTable(c: ToolContext, title: string, rows: UnavailabilityPeriod[]): Block {
    return {
        type: "table",
        title,
        columns: [c.t("column.from"), c.t("column.to"), c.t("column.hours")],
        rows: rows.map((u) => [
            day(c, u.startDate),
            u.endDate ? day(c, u.endDate) : u.kind === "weekly" ? c.t("weekly") : day(c, u.startDate),
            u.startTime && u.endTime ? hours(c, u.startTime, u.endTime) : c.t("allDay"),
        ]),
    };
}
