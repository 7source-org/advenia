import { z } from "zod";
import { transcriptionQuery, transcriptSchema } from "@/features/assistant/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "post",
    path: "/api/v1/me/assistant/{id}/transcriptions",
    idempotency: false,
    tags: ["Assistant"],
    summary: "Transcribe a voice note for you to review and edit before sending it",
    description:
        "Send the recorded audio as the body (WebM, Ogg, MP4, MPEG or WAV, told by its content) and its length in seconds. " +
        "The caps are checked before the audio is read; the audio is transcribed through a verified model allowed by the " +
        "local-only setting and is never stored. Send the reviewed text as a message: screening runs on it then.",
    security: [{ sessionCookie: [] }],
    request: {
        params: z.object({ id: z.string() }),
        query: transcriptionQuery,
        body: { content: { "application/octet-stream": { schema: z.string().meta({ format: "binary" }) } } },
    },
    responses: {
        200: { description: "The transcript", content: { "application/json": { schema: transcriptSchema } } },
        400: error("Missing length, or an unsupported audio format (AI_AUDIO_UNSUPPORTED): type the request instead"),
        401: error("Sign-in required"),
        403: error(
            "Session required, the assistant is not available to you on this Link (AI_NOT_ELIGIBLE), or it is paused after " +
                "repeated unrelated requests (AI_BLOCKED, details.until)",
        ),
        404: error("Link not found for you"),
        409: error("No verified transcription model is allowed now (AI_VOICE_UNAVAILABLE): type the request instead"),
        413: error("Longer (AI_AUDIO_TOO_LONG) or larger (AI_AUDIO_TOO_LARGE) than the Link's caps; details.max"),
        422: error("No speech recognized (AI_TRANSCRIPTION_EMPTY)"),
        429: error("Rate limit exceeded, or the Link's transcriptions per minute (AI_RATE_LIMITED, with Retry-After)"),
        503: error("No authorized transcription model answered (AI_UNAVAILABLE)"),
    },
});
