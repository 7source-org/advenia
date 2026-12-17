"use client";
import * as React from "react";
import { useTranslations } from "next-intl";
import { LoaderCircleIcon, MicIcon, SquareIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { AssistantChat } from "./use-assistant-chat";

/** The formats transcription models are checked with, in the order browsers record them best. */
const formats = ["audio/webm", "audio/ogg", "audio/mp4"];

/**
 * Records a voice note up to the Link's longest one and hands its transcript to the composer for review: nothing is
 * sent until the Person sends the text.
 */
export function VoiceNoteButton({
    chat,
    disabled,
    onTranscript,
}: {
    chat: AssistantChat;
    disabled: boolean;
    onTranscript: (text: string) => void;
}) {
    const t = useTranslations("AssistantChat");
    const [state, setState] = React.useState<"idle" | "recording" | "transcribing">("idle");
    const recorder = React.useRef<MediaRecorder | null>(null);
    // Leaving the screen mid-recording releases the microphone.
    React.useEffect(() => () => recorder.current?.stream.getTracks().forEach((track) => track.stop()), []);

    async function start() {
        let stream: MediaStream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch {
            toast.error(t("microphoneDenied"));
            return;
        }
        const mimeType = formats.find((format) => MediaRecorder.isTypeSupported(format));
        const recording = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
        const chunks: Blob[] = [];
        const started = Date.now();
        const limit = setTimeout(() => recording.state === "recording" && recording.stop(), chat.caps.maxAudioSeconds * 1000);
        recording.ondataavailable = (event) => chunks.push(event.data);
        recording.onstop = async () => {
            clearTimeout(limit);
            stream.getTracks().forEach((track) => track.stop());
            recorder.current = null;
            setState("transcribing");
            const text = await chat.transcribe(new Blob(chunks, { type: recording.mimeType }), (Date.now() - started) / 1000);
            setState("idle");
            if (text) onTranscript(text);
        };
        recorder.current = recording;
        recording.start();
        setState("recording");
    }

    if (state === "recording")
        return (
            <Button
                type="button"
                variant="destructive"
                size="icon"
                aria-label={t("stopRecording")}
                onClick={() => recorder.current?.stop()}>
                <SquareIcon aria-hidden="true" />
            </Button>
        );
    return (
        <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={state === "transcribing" ? t("transcribing") : t("record")}
            aria-busy={state === "transcribing"}
            disabled={disabled || state === "transcribing"}
            onClick={() => void start()}>
            {state === "transcribing" ? <LoaderCircleIcon aria-hidden="true" className="animate-spin" /> : <MicIcon aria-hidden="true" />}
        </Button>
    );
}
