"use client";

import type { KnowledgeSourceSummary } from "./knowledge-api";
import { KnowledgeCard } from "./knowledge-parts";
import { KnowledgeSources, type KnowledgeSourcesProps } from "./knowledge-sources";

/** A Church's knowledge for a Person categories are delegated to: only the sources of those categories. */
export function EditorKnowledge({
    modes,
    ...sources
}: KnowledgeSourcesProps & {
    /** The categories delegated to them, by id, and how each publishes */
    modes: Record<string, "direct" | "approval">;
    choosesPeople: boolean;
}) {
    const direct = ({ categoryId }: KnowledgeSourceSummary) => modes[categoryId] === "direct";
    return (
        <KnowledgeCard>
            <KnowledgeSources
                {...sources}
                rights={{
                    // A live source changes only with publishing rights: who needs approval would take it down
                    editable: (source) => direct(source) || !source.published || source.approval === "pending",
                    approvable: () => false,
                    removable: direct,
                }}
            />
        </KnowledgeCard>
    );
}
