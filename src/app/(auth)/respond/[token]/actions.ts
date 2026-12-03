"use server";
import { z } from "zod";
import { type ResponseLinkAnswer, responseLinkAnswerSchema } from "@/features/response-links/schemas";
import { confirmResponseLink, declineResponseLink } from "@/features/response-links/service";
import { type AssignmentResponse, assignmentResponseSchema } from "@/features/schedules/schemas";
import { runAction } from "@/lib/action";

/** Confirms or declines from a Response link; the token is the proof, nobody needs to be signed in. */
export async function answerResponseLinkAction(token: string, response: AssignmentResponse, input: ResponseLinkAnswer) {
    return runAction(async () => {
        const parsedToken = z.string().min(1).max(200).parse(token);
        const answer = responseLinkAnswerSchema.parse(input);
        return assignmentResponseSchema.parse(response) === "confirm"
            ? confirmResponseLink(null, parsedToken, answer)
            : declineResponseLink(null, parsedToken, answer);
    });
}
