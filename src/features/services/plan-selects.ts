import type { Prisma } from "@prisma/client";

// A leaf module (type imports only): `serviceSelect` and others read these at module load, and a value import here
// could put this module in an import cycle that leaves them undefined while it evaluates.
export const ministryRefSelect = {
    id: true,
    name: true,
    nameKey: true,
    icon: true,
    color: true,
} satisfies Prisma.MinistrySelect;

export const positionRefSelect = {
    id: true,
    name: true,
    nameKey: true,
    defaultCoverage: true,
    archivedAt: true,
} satisfies Prisma.PositionSelect;

export const servicePositionSelect = {
    id: true,
    ministryId: true,
    positionId: true,
    positionKey: true,
    coverage: true,
    coverageOverride: true,
    coverageSource: true,
    needsReview: true,
    ministry: { select: ministryRefSelect },
    position: { select: positionRefSelect },
} satisfies Prisma.ServicePositionSelect;

export const seriesPositionSelect = {
    id: true,
    revisionId: true,
    revisionKey: true,
    ministryId: true,
    positionId: true,
    positionKey: true,
    coverageOverride: true,
    needsReview: true,
    ministry: { select: ministryRefSelect },
    position: { select: positionRefSelect },
} satisfies Prisma.ServiceSeriesPositionSelect;
