import { z } from "zod";
import { isTimeZone } from "./time-zone";

/** An IANA time zone, for contracts and settings. The message is in English: the UI offers zones in selects, not as free text. */
export const timeZoneSchema = z.string().refine(isTimeZone, "must be an IANA time zone, e.g. America/Sao_Paulo");
