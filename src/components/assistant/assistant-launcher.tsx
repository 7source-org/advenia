"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { ExternalLinkIcon, Maximize2Icon, Minimize2Icon, SparklesIcon, XIcon } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useIsMobile } from "@/hooks/use-mobile";
import { isComposing } from "@/lib/composing";
import { cn } from "@/lib/utils";
import { toastFailure } from "@/components/action-failure";
import { useServerAction } from "@/hooks/use-server-action";
import { assistantEvent, type AssistantRequest } from "./assistant-shortcut";
import { type ChatStore, useStoredChat } from "./chat-store";
import { ChatSkeleton } from "./chat-skeleton";
import { loadChat, preloadChat } from "./load-chat";
import { useAttentionCount } from "./use-attention-count";

type ChatCode = Awaited<ReturnType<typeof loadChat>>;

type Props = {
    /** Empty until the chat starts, at its first opening */
    store: ChatStore;
    linkId: string;
    name: string;
    churchName: string;
    churchSlug: string;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onStart: (session: ChatCode["ChatSession"]) => void;
    onRequest: (request: AssistantRequest) => void;
};

/** Gives the composer the focus as the chat takes the skeleton's place, unless the person went on to use the page. */
function FocusOnArrival({ popup, composer }: Record<"popup" | "composer", React.RefObject<HTMLElement | null>>) {
    React.useEffect(() => {
        const focused = document.activeElement;
        if (!focused || focused === document.body || popup.current?.contains(focused)) composer.current?.focus();
    }, [popup, composer]);
    return null;
}

/**
 * The assistant's entry point on every screen of a Church (Option 1): a pill fixed to the bottom-right of the window,
 * opening the Variant A popup. On desktop the popup is a non-modal dialog floating over the page, which it never
 * squeezes or reflows; on mobile it opens as a full-screen modal dialog with the same workspace. The chat's code loads as
 * the person approaches the pill, and its reads start at the first opening.
 */
export function AssistantLauncher({ store, linkId, name, churchName, churchSlug, open, onOpenChange: setOpen, onStart, onRequest }: Props) {
    const t = useTranslations("AssistantChat");
    const mobile = useIsMobile();
    const pathname = usePathname();
    const [expanded, setExpanded] = React.useState(false);
    const launcher = React.useRef<HTMLButtonElement | null>(null);
    const composer = React.useRef<HTMLTextAreaElement | null>(null);
    const popup = React.useRef<HTMLDivElement | null>(null);
    const page = `/${churchSlug}/chat`;
    const chat = useStoredChat(store);
    const attention = useAttentionCount(linkId, !open && pathname !== page, chat?.attention, chat?.reply.ended);

    const [code, setCode] = React.useState<ChatCode | null>(null);
    const call = useServerAction();
    const load = React.useCallback(async () => {
        const result = await call(async () => {
            const loaded = await loadChat();
            setCode(loaded);
            onStart(loaded.ChatSession);
            return { ok: true };
        });
        if (result.ok) return;
        setOpen(false);
        toastFailure(result);
        // Only the focus that the popup had: the person may have closed it, or gone on to use the page
        requestAnimationFrame(() => {
            if (!document.activeElement || document.activeElement === document.body) launcher.current?.focus();
        });
    }, [call, onStart, setOpen]);

    const show = React.useCallback(() => {
        setOpen(true);
        void load();
        // While the chat arrives the focus waits in the popup, where Esc closes it
        requestAnimationFrame(() => (composer.current ?? popup.current)?.focus());
    }, [load, setOpen]);
    const close = () => {
        setOpen(false);
        requestAnimationFrame(() => launcher.current?.focus());
    };
    // Contextual shortcuts open the popup about what is on their screen.
    React.useEffect(() => {
        const listener = (event: Event) => {
            onRequest((event as CustomEvent<AssistantRequest>).detail);
            show();
        };
        window.addEventListener(assistantEvent, listener);
        return () => window.removeEventListener(assistantEvent, listener);
    }, [onRequest, show]);

    // The dedicated page shows the same workspace itself.
    if (pathname === page) return null;

    const workspace = (controls?: React.ReactNode) => {
        if (!code || !chat) return <ChatSkeleton name={name} churchName={churchName} controls={controls} />;
        const { AssistantWorkspace, FollowedLink } = code;
        return (
            // On a phone the chat covers the page a reply links to; the desktop popup floats beside it and stays
            <FollowedLink value={mobile ? () => setOpen(false) : undefined}>
                <AssistantWorkspace
                    chat={chat}
                    name={name}
                    churchName={churchName}
                    composerRef={composer}
                    onEscape={close}
                    controls={controls}
                />
                <FocusOnArrival popup={popup} composer={composer} />
            </FollowedLink>
        );
    };
    /** The workspace answers Esc itself (`onEscape`); before it arrives, the popup does. */
    const escape = (event: React.KeyboardEvent) => {
        if (event.key !== "Escape" || event.defaultPrevented || isComposing(event)) return;
        event.preventDefault();
        close();
    };
    const toPage = (
        <Link
            href={page}
            prefetch={false}
            aria-label={t("openPage")}
            className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
            onClick={() => setOpen(false)}>
            <ExternalLinkIcon aria-hidden="true" />
        </Link>
    );

    return (
        <>
            {open && !mobile && (
                <section
                    ref={popup}
                    id="assistant-popup"
                    role="dialog"
                    tabIndex={-1}
                    onKeyDown={escape}
                    aria-modal="false"
                    aria-label={t("dialog", { name })}
                    className={cn(
                        "fixed right-5 bottom-20 z-40 flex outline-none max-h-[calc(100dvh-7rem)] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-2xl border bg-background shadow-2xl",
                        // The short entrance of the dialogs, and none at all with reduced motion
                        "motion-safe:animate-in motion-safe:duration-100 motion-safe:fade-in-0 motion-safe:zoom-in-95",
                        expanded ? "h-[640px] w-[560px]" : "h-[540px] w-[400px]",
                    )}>
                    {workspace(
                        <>
                            {toPage}
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label={expanded ? t("reduce") : t("expand")}
                                onClick={() => setExpanded((value) => !value)}>
                                {expanded ? <Minimize2Icon aria-hidden="true" /> : <Maximize2Icon aria-hidden="true" />}
                            </Button>
                            <Button type="button" variant="ghost" size="icon-sm" aria-label={t("close")} onClick={close}>
                                <XIcon aria-hidden="true" />
                            </Button>
                        </>,
                    )}
                </section>
            )}
            {mobile && (
                <Dialog
                    open={open}
                    onOpenChange={(next, details) => {
                        // Esc closes a subview first: the workspace decides, then calls close.
                        if (!next && details.reason === "escape-key") return;
                        if (next) show();
                        else close();
                    }}>
                    <DialogContent
                        ref={popup}
                        onKeyDown={escape}
                        aria-modal="true"
                        showCloseButton={false}
                        initialFocus={composer}
                        finalFocus={launcher}
                        className="inset-0 flex h-dvh max-h-none w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 sm:max-w-none">
                        <DialogTitle className="sr-only">{t("dialog", { name })}</DialogTitle>
                        {workspace(
                            <>
                                {toPage}
                                <Button type="button" variant="ghost" size="icon-sm" aria-label={t("close")} onClick={close}>
                                    <XIcon aria-hidden="true" />
                                </Button>
                            </>,
                        )}
                    </DialogContent>
                </Dialog>
            )}
            <button
                ref={launcher}
                id="assistant-launcher"
                style={{ viewTransitionName: "assistant-launcher" }}
                type="button"
                aria-expanded={open}
                aria-controls={open && !mobile ? "assistant-popup" : undefined}
                aria-label={
                    open
                        ? t("launcherClose", { name })
                        : [t("launcherOpen", { name }), ...(attention ? [t("attention", { count: attention })] : [])].join(", ")
                }
                onClick={() => (open ? close() : show())}
                onPointerEnter={preloadChat}
                onFocus={preloadChat}
                className={cn(
                    "fixed right-5 bottom-5 z-40 inline-flex h-12 items-center gap-2 rounded-full px-4 shadow-xl transition-transform motion-safe:hover:scale-[1.02] focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none motion-safe:active:scale-[0.98]",
                    open ? "border bg-card text-foreground" : "bg-primary text-primary-foreground",
                )}>
                {open ? <XIcon className="size-5" aria-hidden="true" /> : <SparklesIcon className="size-5" aria-hidden="true" />}
                <span className="text-sm font-semibold">{open ? t("close") : name}</span>
                {/* Separates the name from its tag in the text the label must contain (WCAG 2.5.3) */}
                {!open && " "}
                {!open && (
                    <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-secondary-foreground uppercase">
                        {t("aiTag")}
                    </span>
                )}
                {/* What awaits the Person: confirmations to approve or review */}
                {!open && attention > 0 && (
                    <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-background px-1.5 text-xs font-semibold text-foreground">
                        {attention}
                    </span>
                )}
            </button>
        </>
    );
}
