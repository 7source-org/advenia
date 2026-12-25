import type { z } from "zod";
import type {
    categoryView,
    delegateView,
    knowledgeHistoryEntry,
    knowledgeSourceForm,
    sourceSummaryView,
    sourceView,
} from "@/features/assistant/schemas";

export type KnowledgeCategory = z.infer<typeof categoryView>;
export type KnowledgeSource = z.infer<typeof sourceView>;
export type KnowledgeSourceSummary = z.infer<typeof sourceSummaryView>;
export type KnowledgeDelegate = z.infer<typeof delegateView>;
/** A change, without the details only the API gives */
export type KnowledgeHistoryEntry = Pick<z.infer<typeof knowledgeHistoryEntry>, "id" | "action" | "user" | "createdAt">;
export type KnowledgePage<T> = { data: T[]; pagination: { page: number; pageSize: number; total: number } };
export type Named = { id: string; name: string };

/** The fields of a source's form */
export type SourceValues = z.input<ReturnType<typeof knowledgeSourceForm>>;

/** Where a Church's knowledge is read and written. */
export const knowledgeRoot = (churchId: string) => `/api/v1/churches/${churchId}/assistant/knowledge/`;
