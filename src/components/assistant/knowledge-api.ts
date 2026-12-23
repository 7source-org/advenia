"use client";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { z } from "zod";
import type { categoryView, sourceSummaryView } from "@/features/assistant/schemas";

export type KnowledgeCategory = z.infer<typeof categoryView>;
export type KnowledgeSourceSummary = z.infer<typeof sourceSummaryView>;

/** Calls the knowledge API; a refusal comes back as its error code, a failure to reach it as null. */
export async function knowledgeRequest<T>(
    url: string,
    init: RequestInit = {},
): Promise<{ ok: true; body: T } | { ok: false; code: string | null }> {
    try {
        const response = await fetch(url, {
            ...init,
            headers: { "Content-Type": "application/json", ...init.headers },
        });
        if (response.status === 204) return { ok: true, body: undefined as T };
        const body = await response.json();
        return response.ok ? { ok: true, body } : { ok: false, code: body.error?.code ?? "" };
    } catch {
        return { ok: false, code: null };
    }
}
export const ifMatch = (updatedAt: string) => ({ "If-Match": '"' + Date.parse(updatedAt) + '"' });

/** The translated text of an error code; none for a code without one, or when the API was not reached (null). */
export function useErrorText() {
    const errors = useTranslations("Errors");
    return (code: string | null) => {
        const key = ("codes." + code) as Parameters<typeof errors.has>[0];
        return code !== null && errors.has(key) ? errors(key) : undefined;
    };
}

/** What a refused call says: its translated code, or what failed. */
export function useRefusalText() {
    const errors = useTranslations("Errors");
    const text = useErrorText();
    return (code: string | null) => text(code) ?? errors(code === null ? "internal" : "invalidData");
}

/** The toast of a refused call. */
export function useRefusal() {
    const text = useRefusalText();
    return (code: string | null) => {
        toast.error(text(code));
    };
}
