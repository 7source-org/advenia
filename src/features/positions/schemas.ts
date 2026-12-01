import type { useTranslations } from "next-intl";
import { z } from "zod";
import { paginationQuery, sortQuery } from "@/lib/api/pagination";

type Validation = ReturnType<typeof useTranslations<"Validation">>;

export const positionSchema = z.object({
    id: z.string(),
    ministryId: z.string(),
    name: z.string().nullable().meta({ description: "Null for the implicit Position, whose label the client localizes" }),
    implicit: z.boolean(),
    defaultCoverage: z.number().int().positive(),
    archivedAt: z.date().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
});

export const createPositionSchema = (t: Validation) =>
    z.object({
        name: z
            .string()
            .trim()
            .min(1, t("positionNameRequired"))
            .max(60, t("maxLength", { max: 60 })),
        defaultCoverage: z
            .number(t("positionCoverageInvalid"))
            .int(t("positionCoverageInvalid"))
            .min(1, t("positionCoverageInvalid"))
            .max(2147483647, t("positionCoverageInvalid")),
    });

export const updatePositionSchema = (t: Validation) => createPositionSchema(t).partial();

export const POSITION_SORT_FIELDS = ["name", "defaultCoverage"] as const;
export const listPositionsQuery = paginationQuery.extend({ sort: sortQuery(POSITION_SORT_FIELDS, "name:asc") });
export type ListPositionsQuery = z.infer<typeof listPositionsQuery>;
export type Position = z.infer<typeof positionSchema>;
export type CreatePositionInput = z.infer<ReturnType<typeof createPositionSchema>>;
export type UpdatePositionInput = z.infer<ReturnType<typeof updatePositionSchema>>;
