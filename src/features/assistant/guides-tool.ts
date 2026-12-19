import { z } from "zod";
import { installedRelease } from "@/lib/release";
import { searchGuides } from "./guides";
import { defineTool } from "./toolkit";

// The official guides tool: how-to answers grounded in the Instance's documentation cache, in the Person's language.
// It only reads public guides, so anyone chatting may use it; the guides it cites are shown beside the reply.

export const officialGuides = defineTool({
    name: "official_guides",
    description:
        "Searches Advenia's official guides for this Advenia release, in the person's language, for how to do something in Advenia. Returns guide passages with their links, or NO_COMPATIBLE_GUIDE.",
    impact: "read",
    input: z.strictObject({ query: z.string().min(2).max(300).describe("What the person wants to know how to do, in their words") }),
    available: () => true,
    async run(c, { query }) {
        const answer = await searchGuides(c.locale, query);
        if (!answer.found)
            return {
                output: {
                    code: "NO_COMPATIBLE_GUIDE",
                    notice: c.t("noCompatibleGuide", { release: installedRelease() }),
                },
            };
        const warning = answer.discontinued ? c.t("unsupportedRelease", { release: answer.release }) : undefined;
        // One citation per guide, naming the sections the answer drew from.
        const cited = [...new Set(answer.guides.map((g) => g.url))].map((url) => {
            const sections = answer.guides.filter((g) => g.url === url);
            const detail = sections.flatMap((g) => (g.section ? [g.section] : [])).join(", ");
            return { label: sections[0]!.title, ...(detail && { detail }), url };
        });
        return {
            output: {
                release: answer.release,
                ...(warning && { warning }),
                guides: answer.guides.map(({ title, section, url, content }) => ({ title, section, url, passage: content })),
            },
            blocks: [
                {
                    type: "sources",
                    title: c.t("officialGuides"),
                    ...(warning && { notice: warning }),
                    items: cited,
                },
            ],
        };
    },
});
