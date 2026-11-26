import { Card } from "@/components/ui/card";
import type { Ministry } from "@/features/ministries/schemas";
import { MinistryTile } from "./ministry-appearance";

/** The design system's MinistryCard: the Ministry's tile in its colour, its name and description. */
export function MinistryCard({ ministry }: { ministry: Pick<Ministry, "name" | "description" | "icon" | "color"> }) {
    return (
        <Card className="h-full flex-row items-start gap-4 px-4">
            <MinistryTile icon={ministry.icon} color={ministry.color} />
            <div className="flex min-w-0 flex-col gap-1">
                <h2 className="text-lg font-semibold break-words">{ministry.name}</h2>
                {ministry.description && <p className="text-sm break-words text-muted-foreground">{ministry.description}</p>}
            </div>
        </Card>
    );
}
