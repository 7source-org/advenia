import type { z } from "zod";
import type { categoryView, sourceSummaryView } from "@/features/assistant/schemas";

export type KnowledgeCategory = z.infer<typeof categoryView>;
export type KnowledgeSourceSummary = z.infer<typeof sourceSummaryView>;
