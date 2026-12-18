import type { Actor } from "@/lib/auth";
import { ApiError } from "@/lib/api/errors";
import { chatLink } from "./setting";
import { runAI } from "./gateway";
import { chatScope } from "./usage";
import { admit, linkSafeguards } from "./safeguards";
import { providerAudioMegabytes } from "./schemas";

// Voice notes from the web chat (and the native app): transcribed for the Person to review and edit before sending, so
// screening runs on the text they send. The audio is held in memory for the call alone: it never reaches storage and
// is wiped once transcribed.

const megabyte = 1024 * 1024;

/** The audio formats transcription models are checked with (`hello.json`), told by their content, never their name. */
export function audioFormat(audio: Uint8Array) {
    const ascii = (start: number, end: number) => String.fromCharCode(...audio.subarray(start, end));
    if (audio[0] === 0x1a && audio[1] === 0x45 && audio[2] === 0xdf && audio[3] === 0xa3) return "audio/webm";
    if (ascii(0, 4) === "OggS") return "audio/ogg";
    if (ascii(4, 8) === "ftyp") return "audio/mp4";
    if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return "audio/wav";
    if (ascii(0, 3) === "ID3" || (audio[0] === 0xff && ((audio[1] ?? 0) & 0xe0) === 0xe0)) return "audio/mpeg";
    return null;
}

const tooLarge = (max: number) =>
    new ApiError(413, "AI_AUDIO_TOO_LARGE", "The voice note is too large. Record a shorter one or type your request.", { max });

async function readAudio(body: ReadableStream<Uint8Array> | null, max: number) {
    if (!body) throw ApiError.badRequest("Send the voice note as the request body", "AI_AUDIO_UNSUPPORTED");
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of body) {
        size += chunk.byteLength;
        if (size > max) {
            await body.cancel().catch(() => undefined);
            throw tooLarge(max);
        }
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

export type VoiceNote = {
    /** Its length in seconds, as the recorder measured it */
    seconds: number;
    /** Its declared size in bytes (`Content-Length`), when known */
    length: number | null;
    body: ReadableStream<Uint8Array> | null;
};

/**
 * Transcribes a voice note of the Person's own Link. Its caps are checked before the audio is read, then the Link's
 * transcription limit and an active block, so nothing is transcribed while the Link is paused. Never counted as abuse.
 * The transcript is cut at the Link's message cap: it fills the composer, where the Person reviews it before sending.
 */
export async function transcribeVoice(
    actor: Actor,
    linkId: string,
    note:
        | VoiceNote
        | {
              seconds: number;
              length: number;
              download: (max: number) => Promise<Buffer>;
          },
) {
    const access = await chatLink(actor, linkId);
    const safeguards = await linkSafeguards(linkId);
    const max = checkAudioLimits(safeguards, actor.via, note.seconds, note.length);
    // Unavailable voice spends nothing of the Link's transcription limit.
    if (!access.voice) throw ApiError.conflict("Voice notes can't be transcribed now. Please type your request.", "AI_VOICE_UNAVAILABLE");
    await admit(linkId, safeguards, "transcription");
    const audio = "download" in note ? await note.download(max) : await readAudio(note.body, max);
    try {
        if (audio.byteLength > max) throw tooLarge(max);
        const mime = audioFormat(audio);
        if (!mime) throw ApiError.badRequest("Unsupported audio format. Please type your request.", "AI_AUDIO_UNSUPPORTED");
        const { text = "" } = await runAI(
            "transcription",
            { check: "transcription", mime, audio },
            // The recorder's declared length (the audio is never transcoded to measure it), bounded by the Link's caps.
            chatScope(actor, access.churchId, "transcription", note.seconds),
        );
        if (!text.trim()) throw new ApiError(422, "AI_TRANSCRIPTION_EMPTY", "No speech was recognized. Try again or type your request.");
        return { text: text.trim().slice(0, safeguards.maxCharacters) };
    } finally {
        audio.fill(0);
    }
}

export function checkAudioLimits(
    safeguards: Awaited<ReturnType<typeof linkSafeguards>>,
    via: Actor["via"],
    seconds?: number,
    length?: number | null,
) {
    const max = Math.min(safeguards.maxAudioMegabytes, via === "whatsapp" ? 10 : providerAudioMegabytes) * megabyte;
    const duration = via === "whatsapp" ? Math.min(300, safeguards.maxAudioSeconds) : safeguards.maxAudioSeconds;
    if (seconds && seconds > duration)
        throw new ApiError(413, "AI_AUDIO_TOO_LONG", "The voice note is too long. Record a shorter one or type your request.", {
            max: duration,
        });
    if (length && length > max) throw tooLarge(max);
    return max;
}
