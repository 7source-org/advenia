import { z } from "zod";
import { locales } from "@/i18n/config";

/** What a Response link shows: the Assignment as it stands now, or that it no longer applies. */
export const responseLinkSchema = z
    .object({
        /** `noLongerApplies`: the Assignment, the Person's Link, the Schedule or the Service is gone, or it ended */
        state: z.enum(["open", "noLongerApplies"]),
        /** The language the page is written in: the Person's, else the Church's */
        language: z.enum(locales),
        church: z.object({ name: z.string() }).nullable(),
        person: z.object({ name: z.string() }).nullable(),
        /** null when it no longer applies */
        assignment: z
            .object({
                id: z.string(),
                service: z.string(),
                ministry: z.string(),
                /** null: the Ministry's implicit Position */
                position: z.string().nullable(),
                /** The Service's local date and hours, as announced */
                localDate: z.iso.date(),
                startTime: z.string(),
                endTime: z.string(),
                /** null while its hours are under review */
                startsAt: z.date().nullable(),
                endsAt: z.date().nullable(),
                /** IANA time zone the Service's hours are shown in */
                timeZone: z.string(),
                status: z.enum(["pending", "confirmed", "declined"]),
                /** The current publication: send it back when answering */
                publishedAt: z.date(),
                /** The announced local confirmation deadline date (YYYY-MM-DD); null = none */
                confirmationDeadline: z.string().nullable(),
                /** Pending past the deadline: an answer is still taken until the Service ends */
                overdue: z.boolean(),
                /** The Schedule was published again (republished or rescheduled) since the link was sent */
                outdated: z.boolean(),
                canConfirm: z.boolean(),
                canDecline: z.boolean(),
                /** Why answers are closed for now (an error code such as SCHEDULE_SERVICE_TIME_PENDING), or null */
                unavailable: z.string().nullable(),
            })
            .nullable(),
    })
    .meta({ id: "ResponseLink" });
export type ResponseLink = z.infer<typeof responseLinkSchema>;

/** An answer from a Response link: the publication it answers (default: the one the link was sent for). */
export const responseLinkAnswerSchema = z.object({ publishedAt: z.iso.datetime().optional() }).meta({ id: "ResponseLinkAnswer" });
export type ResponseLinkAnswer = z.infer<typeof responseLinkAnswerSchema>;
