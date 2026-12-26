"use client";
import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { MicIcon, SquareIcon } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { ChatAccess } from "./use-access";

/** The formats transcription models are checked with, in the order browsers record them best. */
const formats = ["audio/webm", "audio/ogg", "audio/mp4"];

/** Minutes and seconds, as in "1:05" */
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/**
 * Records a voice note up to the Link's longest one and hands its transcript to the composer for review: nothing is
 * sent until the Person sends the text. A recording ends with the composer that shows it: leaving releases the
 * microphone and discards what was recorded.
 */
export function useVoiceNote(access: ChatAccess, onTranscript: (text: string) => void) {
    const t = useTranslations("AssistantChat");
    const limit = access.caps.maxAudioSeconds;
    const [state, setState] = React.useState<"idle" | "recording" | "transcribing">("idle");
    const [elapsed, setElapsed] = React.useState(0);
    /** The composer is on screen */
    const present = React.useRef(false);
    /** The browser is asking the Person for the microphone */
    const asking = React.useRef(false);
    const current = React.useRef<{ stop: () => void; discard: () => void } | null>(null);
    React.useEffect(() => {
        present.current = true;
        return () => {
            present.current = false;
            current.current?.discard();
        };
    }, []);

    async function start() {
        if (asking.current) return;
        if ((typeof window !== "undefined" && window.isSecureContext === false) || !navigator.mediaDevices?.getUserMedia) {
            if (present.current) toast.error(t("microphoneRequiresHttps"));
            return;
        }
        asking.current = true;
        let stream: MediaStream | undefined;
        const release = () => stream?.getTracks().forEach((track) => track.stop());
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            // Allowed too late: the Person already left.
            if (present.current) record(stream, release);
            else release();
        } catch (error) {
            release();
            if (present.current) {
                const name = error instanceof Error ? error.name : "";
                if (name === "SecurityError") toast.error(t("microphoneRequiresHttps"));
                else if (name === "NotFoundError" || name === "DevicesNotFoundError") toast.error(t("microphoneNotFound"));
                else toast.error(t("microphoneDenied"));
            }
        } finally {
            asking.current = false;
        }
    }

    function record(stream: MediaStream, release: () => void) {
        const mimeType = formats.find((format) => MediaRecorder.isTypeSupported(format));
        const recording = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
        const chunks: Blob[] = [];
        recording.start();
        const started = Date.now();
        const seconds = () => Math.min(limit, (Date.now() - started) / 1000);
        const stop = () => {
            if (recording.state === "recording") recording.stop();
        };
        const clockTimer = setInterval(() => setElapsed(Math.floor(seconds())), 250);
        const limitTimer = setTimeout(stop, limit * 1000);
        const end = () => {
            clearInterval(clockTimer);
            clearTimeout(limitTimer);
            current.current = null;
            release();
        };
        recording.ondataavailable = (event) => chunks.push(event.data);
        recording.onstop = async () => {
            const length = seconds();
            end();
            setState("transcribing");
            const text = await access.actions.transcribe(new Blob(chunks, { type: recording.mimeType }), length);
            setState("idle");
            if (text && present.current) onTranscript(text);
        };
        current.current = {
            stop,
            discard: () => {
                // The recorder stops when its tracks end, and must have nothing left to hand over.
                recording.ondataavailable = null;
                recording.onstop = null;
                stop();
                end();
            },
        };
        setElapsed(0);
        setState("recording");
    }

    return { state, elapsed, limit, start, stop: () => current.current?.stop() };
}
type VoiceNote = ReturnType<typeof useVoiceNote>;

/** The time of the recording against its limit, and the announcement of its start and its transcription. */
export function VoiceNoteStatus({ note: { state, elapsed, limit } }: { note: VoiceNote }) {
    const t = useTranslations("AssistantChat");
    const format = useFormatter();
    const minutes = limit % 60 === 0;
    const length = format.number(minutes ? limit / 60 : limit, {
        style: "unit",
        unit: minutes ? "minute" : "second",
        unitDisplay: "long",
    });
    return (
        <>
            {state === "recording" && (
                <p role="timer" className="mb-2 text-xs text-muted-foreground tabular-nums">
                    {t("recording", { elapsed: clock(elapsed), limit: clock(limit) })}
                </p>
            )}
            {/* Always present, so its changes are announced */}
            <p role="status" className="sr-only">
                {state === "recording" ? t("recordingStarted", { limit: length }) : state === "transcribing" && t("transcribing")}
            </p>
        </>
    );
}

/** One button in every state, so the focus stays on it from the start of a recording to its end. */
export function VoiceNoteButton({ note: { state, start, stop }, disabled }: { note: VoiceNote; disabled: boolean }) {
    const t = useTranslations("AssistantChat");
    const recording = state === "recording";
    const transcribing = state === "transcribing";
    return (
        <Button
            type="button"
            variant={recording ? "destructive" : "outline"}
            size="icon"
            aria-label={recording ? t("stopRecording") : transcribing ? t("transcribing") : t("record")}
            aria-busy={transcribing}
            disabled={transcribing || (disabled && !recording)}
            onClick={() => (recording ? stop() : void start())}>
            {recording ? <SquareIcon aria-hidden="true" /> : transcribing ? <Spinner /> : <MicIcon aria-hidden="true" />}
        </Button>
    );
}
