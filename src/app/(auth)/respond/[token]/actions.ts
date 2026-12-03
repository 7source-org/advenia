"use server";
import { type ResponseLinkAnswer, responseLinkAnswerSchema } from "@/features/response-links/schemas";
import { confirmResponseLink, declineResponseLink } from "@/features/response-links/service";
import { runAction } from "@/lib/action";

/** Confirms or declines from a Response link; the token is the proof, nobody needs to be signed in. */
export async function answerResponseLinkAction(token: string, response: "confirm" | "decline", input: ResponseLinkAnswer) {
    return runAction(async () => {
        const answer = responseLinkAnswerSchema.parse(input);
        return response === "confirm" ? confirmResponseLink(null, token, answer) : declineResponseLink(null, token, answer);
    });
}
