import type { useTranslations } from "next-intl";
import { z } from "zod";
import { paginationQuery, paginatedSchema } from "@/lib/api/pagination";

type Validation = ReturnType<typeof useTranslations<"Validation">>;

const monthSchema = z.string().regex(/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/);
const localDateSchema = z.iso.date().refine((value) => !value.startsWith("0000"));
const localTimeSchema = z.iso.time({ precision: -1 });

export const createServiceSchema = (t: Validation) =>
    z.object({
        name: z.string().trim().min(1, t("serviceNameRequired")).max(120, t("serviceNameTooLong")),
        localDate: z.iso.date(t("serviceDateInvalid")).refine((value) => !value.startsWith("0000"), t("serviceDateInvalid")),
        startTime: z.iso.time({ precision: -1, error: t("serviceTimeInvalid") }),
        endTime: z.iso.time({ precision: -1, error: t("serviceTimeInvalid") }),
        endsNextDay: z.boolean(),
    });

export type CreateServiceInput = z.infer<ReturnType<typeof createServiceSchema>>;

export const serviceSchema = z.object({
    id: z.string(),
    name: z.string(),
    localDate: localDateSchema,
    startTime: localTimeSchema,
    endTime: localTimeSchema,
    endsNextDay: z.boolean(),
    timeZone: z.string(),
    startsAt: z.date(),
    endsAt: z.date(),
    createdAt: z.date(),
    updatedAt: z.date(),
});

export const listServicesQuery = paginationQuery.extend({ month: monthSchema.optional() });
export type ListServicesQuery = z.infer<typeof listServicesQuery>;
export type Service = z.infer<typeof serviceSchema>;

export const serviceMonthSchema = paginatedSchema(serviceSchema).extend({
    month: monthSchema,
    days: z.array(z.object({ localDate: localDateSchema, count: z.number().int() })),
});
export type ServiceMonth = z.infer<typeof serviceMonthSchema>;
