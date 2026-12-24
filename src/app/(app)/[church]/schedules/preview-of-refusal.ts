import type { ActionResult } from "@/lib/action";

type Schemas = typeof import("@/features/schedules/schemas");
type Parser<Preview> = { safeParse: (value: unknown) => { success: true; data: Preview } | { success: false } };

/**
 * The new preview that comes with the refusal of a stale one, when there is one. The schemas that check it arrive only now:
 * few people meet this, and the page does without them.
 */
export async function previewOfRefusal<Preview>(
    { code, details }: Extract<ActionResult, { ok: false }>,
    schemaIn: (schemas: Schemas) => Parser<Preview>,
): Promise<Preview | undefined> {
    if (code !== "SCHEDULE_PREVIEW_STALE" || !details || typeof details !== "object" || !("preview" in details)) return undefined;
    // Without them the refusal is told as any other
    const schemas = await import("@/features/schedules/schemas").catch(() => undefined);
    const parsed = schemas && schemaIn(schemas).safeParse(details.preview);
    return parsed?.success ? parsed.data : undefined;
}
