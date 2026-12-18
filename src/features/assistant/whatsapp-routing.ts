import { z } from "zod";

// Scope provider event ids and saved selections to the specific sending connection.
export const metaConnection = (account: string, number: string) => `meta:${account}:${number}`;
export const evolutionConnection = (churchId: string, scope: string) => `evolution:${churchId}:${scope}`;
/** The provider a connection goes through. */
export const providerOf = (connection: string) => (connection.startsWith("meta:") ? "meta" : "evolution");
export const dedicatedChurch = (connection: string) => /^evolution:([^:]+):/.exec(connection)?.[1];

const sourceSchema = z.object({
    kind: z.enum(["message", "task", "approval", "approvals", "tasks"]),
    id: z.string().min(1),
    version: z.string().optional(),
});
export type Source = z.infer<typeof sourceSchema>;
export function readCursor(value: string) {
    try {
        return sourceSchema.safeParse(JSON.parse(value)).data;
    } catch {
        return undefined;
    }
}
