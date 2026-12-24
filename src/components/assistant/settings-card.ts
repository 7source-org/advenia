import type { ActionResult } from "@/lib/action";

/**
 * What a card of the assistant's settings takes, the Instance's or a Church's. All the cards edit one record, so each has the
 * record's `id` and `version` and saves over the version `usePageForm` gives it.
 */
export type SettingsCard<Values, Change = Values> = {
    /** The Church's id, or `INSTANCE_AI` */
    id: string;
    values: Values;
    /** The record's `updatedAt` (ISO) */
    version: string;
    /** Answers with what was kept and the new version */
    onSave: (change: Change, version: string) => Promise<ActionResult<{ values: Values; version: string }>>;
};

/** The one record of the Instance's AI settings */
export const INSTANCE_AI = "instance-ai";

/** The answer of a save, for the card that sent it: its own part of the record. */
export const keptBy = <Settings extends { updatedAt: string }, Values>(
    result: ActionResult<Settings>,
    pick: (settings: Settings) => Values,
) => (result.ok ? { ok: true as const, data: { values: pick(result.data), version: result.data.updatedAt } } : result);
