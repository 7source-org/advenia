import { createHash } from "node:crypto";
import type { Moment } from "./moment";
import type { Phrase } from "./phrases";
import type { WelcomeSubject } from "./schemas";

const SABBATH_PART = { night: "sabbathNight", morning: "sabbathMorning", afternoon: "sabbathAfternoon" } as const;

/**
 * Draws a subject's phrase for a moment from nothing but the subject, the date and the part of the day, so every
 * server of the same version, web and API alike, gives everyone the same one and nothing is stored.
 *
 * On the Sabbath, only its phrases. At any other time, half of the draws pick among the phrases tied to the moment, when
 * there are any, and half among those for any moment.
 */
export function drawPhrase(phrases: readonly Phrase[], subject: WelcomeSubject, { date, part, period }: Moment): Phrase {
    const of = (...moments: Phrase["moment"][]) => phrases.filter(({ moment }) => moments.includes(moment));
    const digest = createHash("sha256").update(`${subject}|${date}|${part}`).digest();
    const pick = (among: Phrase[]) => among[digest.readUInt32BE(0) % among.length]!;

    if (period === "sabbath") return pick(of("sabbath", SABBATH_PART[part]));

    const tied = period === "friday" ? of(part, "friday") : of(part);
    // Another byte than the pick's: whether a draw is tied says nothing about which phrase it gives
    const drawTied = tied.length > 0 && digest.readUInt8(4) % 2 === 0;
    return pick(drawTied ? tied : of("any"));
}
