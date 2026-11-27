import { z } from "zod";
import type { Locale } from "@/i18n/config";

// Contract of the persons feature (ADR 0005): a Person is kept once per Instance, with or without a Login, and a Link
// ties it to one Church. Used by the service, the API routes and the OpenAPI documentation.

/**
 * A Person's effective identity: name, e-mail, photo, language and time zone come from the login when there is one,
 * otherwise from the Person; phone and birth date always from the Person. Nothing is copied between the two tables.
 */
export type EffectiveIdentity = {
    personId: string;
    /** The login (Better Auth user) id; null for a Person without a login */
    userId: string | null;
    name: string;
    email: string | null;
    /** Picture URL (the login's avatar); null = none */
    photo: string | null;
    /** null = the Church's default language */
    language: Locale | null;
    /** Only a login has one: a Person without a login takes the Church's */
    timeZone: string | null;
    /** E.164 */
    phone: string | null;
    birthDate: Date | null;
};

/** What `GET /api/v1/me` adds about the caller's own Person. */
export const myPersonSchema = z.object({
    /** The caller's Person: how every Church-scoped contract refers to them */
    personId: z.string(),
    /** E.164; null = none */
    phone: z.string().nullable(),
    /** Calendar date (YYYY-MM-DD); null = not given */
    birthDate: z.iso.date().nullable(),
});

export type MyPerson = z.infer<typeof myPersonSchema>;
