import { describe, expect, it } from "vitest";
import { createChurchSchema, reminderDaysInputSchema } from "./schemas";

// The translator echoes the key, so each assertion names the message the person sees
const schema = createChurchSchema(((key: string) => key) as never);

const valid = {
    name: "IASD Central",
    slug: "iasd-central",
    country: "BR",
    timeZone: "America/Sao_Paulo",
    defaultLanguage: "pt-BR",
    administratorEmail: "ana@example.com",
    administratorName: "Ana Souza",
};

const messagesFor = (input: Record<string, unknown>) => {
    const result = schema.safeParse(input);
    return result.success ? {} : Object.fromEntries(result.error.issues.map((issue) => [issue.path.join("."), issue.message]));
};

describe("createChurchSchema", () => {
    it("accepts every required setting", () => {
        expect(schema.parse({ ...valid, name: "  IASD Central  ", slug: " iasd-central " })).toEqual(valid);
    });

    it.each([
        ["ab", "slugInvalid"],
        ["IASD-Central", "slugInvalid"],
        ["são-josé", "slugInvalid"],
        ["settings", "slugReserved"],
        ["churches", "slugReserved"],
    ])("rejects the slug %s (%s)", (slug, message) => {
        expect(messagesFor({ ...valid, slug })).toEqual({ slug: message });
    });

    it("requires a name, a known country, an IANA time zone and a shipped language", () => {
        expect(messagesFor({ ...valid, name: "A", country: "XX", timeZone: "Mars/Olympus", defaultLanguage: "fr" })).toEqual({
            name: "churchNameRequired",
            country: "countryRequired",
            timeZone: "timeZoneRequired",
            defaultLanguage: "languageRequired",
        });
    });

    it("requires the first Church administrator's e-mail; the name is optional", () => {
        expect(messagesFor({ ...valid, administratorEmail: "ana" })).toEqual({ administratorEmail: "emailInvalid" });
        const { administratorName: _name, ...withoutName } = valid;
        expect(schema.parse(withoutName)).toEqual(withoutName);
    });
});

describe("reminderDaysInputSchema", () => {
    const days = reminderDaysInputSchema(((key: string) => key) as never);
    const messageOf = (input: unknown) => {
        const result = days.safeParse(input);
        return result.success ? null : result.error.issues[0]!.message;
    };

    it("keeps up to 3 distinct whole numbers from 1 to 30, largest first; empty turns reminders off", () => {
        expect(days.parse([1, 7])).toEqual([7, 1]);
        expect(days.parse([30, 1, 14])).toEqual([30, 14, 1]);
        expect(days.parse([])).toEqual([]);
    });

    it.each([
        [[0], "reminderDaysInvalid"],
        [[31], "reminderDaysInvalid"],
        [[1.5], "reminderDaysInvalid"],
        [[7, 7], "reminderDaysRepeated"],
        [[1, 2, 3, 4], "reminderDaysTooMany"],
        [null, "reminderDaysInvalid"],
    ])("refuses %j (%s)", (input, message) => {
        expect(messageOf(input)).toBe(message);
    });
});
