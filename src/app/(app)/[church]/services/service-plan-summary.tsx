import { getFormatter, getTranslations } from "next-intl/server";
import type { ServicePlanMinistry, ServiceSeriesPlanMinistry } from "@/features/services/schemas";

export async function ServicePlanSummary({ ministries }: { ministries: readonly (ServicePlanMinistry | ServiceSeriesPlanMinistry)[] }) {
    if (!ministries.length) return null;
    const [t, tPositions, format] = await Promise.all([getTranslations("Services"), getTranslations("Positions"), getFormatter()]);

    return (
        <ul className="flex flex-wrap gap-2 pt-1">
            {ministries.map((ministry) => (
                <li
                    key={ministry.ministryId}
                    className="flex flex-wrap items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-sm text-muted-foreground">
                    <span className="font-medium text-foreground">{ministry.name}</span>
                    <span>
                        {ministry.positions
                            .map((position) =>
                                t(position.needsReview ? "positionNeedsReview" : "planPositionItem", {
                                    position: position.implicit ? tPositions("implicit") : (position.name ?? ""),
                                    coverage: format.number(position.coverage),
                                }),
                            )
                            .join(", ")}
                    </span>
                </li>
            ))}
        </ul>
    );
}
