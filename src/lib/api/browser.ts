// How the browser reads the answers of `/api/v1`. Screens use `useApiRequest` (src/hooks/use-api-request.ts), which adds the
// person's language; streams and files, which read their own body, use the parts here.

/** The header that says which version of a row is being changed: `updatedAt` in the format of `etagOf` (`concurrency.ts`). */
export const versionHeader = (updatedAt: string) => ({ "If-Match": `"${Date.parse(updatedAt)}"` });

/** A refusal as the API tells it, with the names of the fields it does not accept. */
export type ApiFailure = { status: number; code: string; details?: unknown; fields: string[] };

/** The refusal in an answer other than 2xx; a proxy's page, with no code, is an internal error. */
export async function readFailure(response: Response): Promise<ApiFailure> {
    const body = (await response.json().catch(() => null)) as { error?: { code?: string; details?: unknown } } | null;
    const details = body?.error?.details;
    const { fieldErrors } = (details ?? {}) as { fieldErrors?: Record<string, string[]> };
    const fields = Object.entries(fieldErrors ?? {}).flatMap(([name, messages]) => (messages?.length ? [name] : []));
    return { status: response.status, code: body?.error?.code ?? "INTERNAL_ERROR", details, fields };
}
