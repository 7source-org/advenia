import { z } from "zod";
import type { ChurchPermission } from "@/lib/auth/permissions";
import { operationOf, type Tool, type ToolContext } from "./toolkit";

// What a turn in a registered WhatsApp group may use, and who may read its reply. A group's Ministry and operation
// restrictions only narrow the tools the sender may use already. A reply goes to the group only when each of its reads
// is one the group's audience may see (Service times, Published Schedules, Ministries), under a permission everyone
// there holds; anything else (an action, a confirmation, personal or administrative data, a draft) is the requester's
// alone, in a private chat.

export type GroupTurn = {
    groupId: string;
    /** Ministries the group allows (empty: any the sender may act on) */
    ministryIds: string[];
    /** Operations the group allows (empty: any the sender may use) */
    operations: string[];
    /** The Church permissions everyone in the group must hold to read the reply */
    needs: Set<ChurchPermission>;
    /** Whether the reply is for the requester only */
    private: boolean;
};

/** The reads a group may be shown, by the Church permission each one's result needs. */
const sharedReads: Partial<Record<string, ChurchPermission>> = {
    services: "church:services",
    ministries: "church:ministries",
    schedule: "church:schedules",
    service_schedule: "church:schedules",
    monthly_schedule: "church:schedules",
};

const ministryOf = (tool: Tool) => tool.input instanceof z.ZodObject && "ministryId" in tool.input.shape;

/**
 * The tools of a group turn: only the group's operations and, when it names Ministries, only tools about one of them
 * (asked by `ministryId`) or about none (the Church's Services). Without a group, the tools unchanged.
 */
export function narrow(tools: Tool[], group: GroupTurn | undefined): Tool[] {
    if (!group) return tools;
    const { ministryIds, operations } = group;
    return tools.flatMap((tool): Tool[] => {
        if (operations.length && !operations.includes(tool.name)) return [];
        const narrowed =
            !ministryIds.length || !ministryOf(tool)
                ? tool
                : {
                      ...tool,
                      input: tool.input.refine((value) => ministryIds.includes((value as { ministryId?: string }).ministryId ?? ""), {
                          path: ["ministryId"],
                          message: "A Ministry this group may not ask about",
                      }),
                  };
        if (ministryIds.length && !ministryOf(tool) && tool.name !== "services") return [];
        // A Schedule not published yet is for those who manage it, never for a group.
        if (tool.name !== "schedule") return [narrowed];
        return [
            {
                ...narrowed,
                async run(context, input, approved) {
                    const outcome = await tool.run(context, input, approved);
                    if ((outcome.output as { status?: string } | null)?.status !== "published") group.private = true;
                    return outcome;
                },
            },
        ];
    });
}

/** Records what a tool that ran in a group turn asks of its audience: a shared read's permission, or privacy. */
export function inGroup(group: GroupTurn, tool: Tool | undefined, context: Pick<ToolContext, "mode">) {
    const need = tool && sharedReads[tool.name];
    if (!tool || !need || tool.impact !== "read" || tool.secrets?.length || context.mode(operationOf(tool)) !== "auto")
        group.private = true;
    else group.needs.add(need);
}
