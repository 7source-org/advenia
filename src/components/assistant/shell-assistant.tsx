"use client";
import { usePathname } from "next/navigation";
import { churchSlugOfPath } from "@/features/churches/slug";
import type { ShellChurch } from "@/components/layout/app-shell";
import { AssistantLauncher } from "./assistant-launcher";

/** The launcher of the Church in the URL, when the person may chat with its assistant there. */
export function ShellAssistant({ churches }: { churches: ShellChurch[] }) {
    const slug = churchSlugOfPath(usePathname());
    const church = slug ? churches.find((c) => c.slug === slug) : undefined;
    if (!church?.assistant) return null;
    // One chat state per Link: switching Churches starts from that Church's conversations.
    return (
        <AssistantLauncher
            key={church.assistant.linkId}
            linkId={church.assistant.linkId}
            name={church.assistant.name}
            churchName={church.name}
            churchSlug={church.slug}
        />
    );
}
