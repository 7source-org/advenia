import type { Locale } from "@/i18n/config";
import type { WelcomeSubject } from "../schemas";
import type { Passage } from "../verses";
import { access } from "./access";
import { administration } from "./administration";
import { home } from "./home";
import { ministries } from "./ministries";
import { people } from "./people";
import { schedules } from "./schedules";
import { services } from "./services";
import { swaps } from "./swaps";

// Our phrases, by subject. Rules of writing: README.md. Loaded only on the server.

export type Phrase = {
    /** Fixed and unique in the app: never reused for another phrase */
    code: string;
    /** Apart from the text: screen readers skip it */
    emoji: string;
    /** When it may be drawn; the Sabbath ones for the whole of it or for one of its parts, `friday` by day */
    moment: "any" | "morning" | "afternoon" | "night" | "friday" | "sabbath" | "sabbathNight" | "sabbathMorning" | "sabbathAfternoon";
    /** The verse it quotes, in the translation of each language */
    passage: Passage;
    /** Messages and sheets may carry its verse without the phrase */
    standsAlone?: true;
    text: Record<Locale, string>;
};

export const PHRASES: Record<WelcomeSubject, readonly Phrase[]> = {
    home,
    access,
    schedules,
    services,
    ministries,
    people,
    swaps,
    administration,
};
