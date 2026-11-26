import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import type { Ministry } from "@/features/ministries/schemas";
import { MinistryTile } from "./ministry-appearance";

type MinistryCardProps = {
    ministry: Pick<Ministry, "name" | "description" | "icon" | "color">;
    /** What the viewer may do with it (shown only to those who may) */
    actions?: ReactNode;
};

/** The design system's MinistryCard: the Ministry's tile in its colour, its name and description. */
export function MinistryCard({ ministry, actions }: MinistryCardProps) {
    return (
        <Card className="h-full flex-row items-start gap-4 px-4">
            <MinistryTile icon={ministry.icon} color={ministry.color} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h2 className="text-lg font-semibold break-words">{ministry.name}</h2>
                {ministry.description && <p className="text-sm break-words text-muted-foreground">{ministry.description}</p>}
            </div>
            {actions && <div className="-mt-1 -mr-2 shrink-0">{actions}</div>}
        </Card>
    );
}
