import { useTranslations } from "next-intl";
import { useCallback } from "react";
import type { ActionResult } from "@/lib/action";
import { type ApiFailure, readFailure, versionHeader } from "@/lib/api/browser";

type ApiRequest = Omit<RequestInit, "body" | "headers"> & {
    /** Sent as JSON */
    body?: unknown;
    /** `updatedAt` of the row being changed: refused with `STALE_RESOURCE` when someone else changed it meanwhile */
    version?: string;
    headers?: Record<string, string>;
};

/**
 * How the browser calls `/api/v1` with `fetch`. It answers as a Server Action does, so the refusal is shown in the same way:
 * `applyRefusal` in a form, else `toastFailure` or `ActionFailure`. Its text is in the person's language, by `code`; the fields
 * refused come in `fieldErrors` with a general text, since the API's own is English. Nothing is ever sent again by itself.
 *
 * First data comes from the page, and what is read again uses `usePrivateRead`.
 *
 * @example
 * const request = useApiRequest();
 * const result = await request<Settings>(url, { method: "PATCH", version: settings.updatedAt, body: input });
 */
export function useApiRequest() {
    const t = useTranslations("Errors");
    const tValidation = useTranslations("Validation");
    return useCallback(
        async <T>(path: string, { body, version, headers, ...init }: ApiRequest = {}): Promise<ActionResult<T>> => {
            const refuse = ({ status, code, details, fields }: ApiFailure): ActionResult<T> => {
                const key = `codes.${code}` as Parameters<typeof t.has>[0];
                return {
                    ok: false,
                    error: t.has(key) ? t(key) : t(status >= 500 ? "internal" : "invalidData"),
                    code,
                    details,
                    ...(fields.length > 0 && { fieldErrors: Object.fromEntries(fields.map((name) => [name, [tValidation("invalid")]])) }),
                };
            };
            let response;
            try {
                response = await fetch(path, {
                    ...init,
                    headers: { "Content-Type": "application/json", ...(version && versionHeader(version)), ...headers },
                    ...(body !== undefined && { body: JSON.stringify(body) }),
                });
            } catch {
                return { ok: false, error: t("noConnection"), code: "NO_CONNECTION" };
            }
            if (!response.ok) return refuse(await readFailure(response));
            if (response.status === 204) return { ok: true, data: undefined as T };
            try {
                return { ok: true, data: (await response.json()) as T };
            } catch {
                return refuse({ status: 500, code: "INTERNAL_ERROR", fields: [] });
            }
        },
        [t, tValidation],
    );
}
