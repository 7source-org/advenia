import type { useTranslations } from "next-intl";
import { z } from "zod";
import { locales } from "@/i18n/config";
import { paginationQuery, sortQuery } from "@/lib/api/pagination";
import { ROLES } from "@/lib/auth/permissions";

// Contract of the users feature — used by the service, the API routes and the OpenAPI documentation.

type ValidationT = ReturnType<typeof useTranslations<"Validation">>;

export const userSchema = z.object({
    id: z.string(),
    name: z.string(),
    email: z.email(),
    /** Profile picture URL (`GET /api/v1/users/{id}/avatar?v=...`); null = no picture */
    image: z.string().nullable(),
    /** Global role: `admin` is an Instance administrator (a Church administrator is a role in that Church, on its Link) */
    role: z.enum(ROLES),
    /** false = deactivated: can't sign in, sessions and API keys stop working */
    active: z.boolean(),
    emailVerified: z.boolean(),
    createdAt: z.date(),
    updatedAt: z.date(),
});

export type User = z.infer<typeof userSchema>;

export const listUsersQuery = paginationQuery.extend({
    /** Case-insensitive match on name or email */
    search: z.string().trim().min(1).max(100).optional(),
    role: z.enum(ROLES).optional(),
    sort: sortQuery(["name", "email", "role", "createdAt"], "name:asc"),
});

export type ListUsersQuery = z.infer<typeof listUsersQuery>;

/** Invite: creates the account and e-mails a link to choose the password. */
export const inviteUserSchema = (t: ValidationT) =>
    z.object({
        name: z
            .string()
            .trim()
            .min(2, t("nameRequired"))
            .max(100, t("maxLength", { max: 100 })),
        email: z.email(t("emailInvalid")),
        role: z.enum(ROLES),
        /** Language of the invite e-mail (defaults to APP_DEFAULT_LOCALE) */
        locale: z.enum(locales).optional(),
    });

export type InviteUserInput = z.infer<ReturnType<typeof inviteUserSchema>>;

/** PATCH: only the fields sent change. */
export const updateUserSchema = z.object({ role: z.enum(ROLES), active: z.boolean() }).partial();

export type UpdateUserInput = z.infer<typeof updateUserSchema>;
