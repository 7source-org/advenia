"use client";

import { createDocument, type Editor, EditorContent, getHTMLFromFragment, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { BoldIcon, Heading2Icon, Heading3Icon, ItalicIcon, LinkIcon, ListIcon, ListOrderedIcon, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type Ref, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { copyFormats } from "@/hooks/use-copy";
import { cn } from "@/lib/utils";
import { EDITOR_BOX, EDITOR_TEXT, EDITOR_TOOLBAR } from "./rich-text-editor-skeleton";

const LINK_PROTOCOLS = /^(https?:|mailto:)/i;

/** What a link may point to: a web page or an e-mail address (the server's allowlist enforces it again). */
const linkAllowed = (href: string) => LINK_PROTOCOLS.test(href.trim());

/** A bare address typed as "example.org" or "someone@example.org" becomes a link the allowlist keeps. */
function normalizeHref(value: string): string {
    const href = value.trim();
    if (!href || linkAllowed(href)) return href;
    return /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(href) ? `mailto:${href}` : `https://${href}`;
}

/** Pasted content as plain paragraphs: no formatting, images, tables or colours come in with it. */
function pastedParagraphs(text: string) {
    return text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => ({ type: "paragraph", content: [{ type: "text", text: line }] }));
}

/** A text as the editor writes it, whatever order or attributes the stored one had. */
const asWritten = (editor: Editor, html: string) => getHTMLFromFragment(createDocument(html, editor.schema).content, editor.schema);

export type RichTextEditorHandle = {
    focus: () => void;
    /** Copies the whole text, with and without its formatting. False: the browser could not, and the text is selected instead. */
    copy: () => Promise<boolean>;
};

type RichTextEditorProps = {
    /** The HTML shown; another one from outside replaces the text */
    value: string;
    onChange: (html: string) => void;
    /** The text as it is kept: written back to it, `onChange` gives it as it was, so it is no change */
    original?: string;
    ref?: Ref<RichTextEditorHandle>;
    /** The label's id: names the editing area */
    labelledBy: string;
    /** BCP 47 language tag of the text being edited, for spellcheck and screen readers */
    lang?: string;
    disabled?: boolean;
    className?: string;
};

/**
 * A minimal WYSIWYG editor for rich text (the Privacy notice, first): headings, bold, italic, bullet and numbered lists
 * and links; nothing else, pasted formatting included. Its HTML is sanitised again on the server.
 *
 * Load it with `OnDemand`, behind `RichTextEditorSkeleton`: it is heavy, and it needs the browser to render at all.
 */
export function RichTextEditor({ value, onChange, original, ref, labelledBy, lang, disabled = false, className }: RichTextEditorProps) {
    /** The text here, as `value` last had it or `onChange` last gave it */
    const shown = useRef(value);
    // This editor, for its paste handler (set before any paste can happen)
    const editorRef = useRef<Editor | null>(null);
    const editor = useEditor({
        // There from the first render, so it takes the skeleton's place at the same height
        immediatelyRender: true,
        editable: !disabled,
        extensions: [
            StarterKit.configure({
                heading: { levels: [2, 3] },
                blockquote: false,
                code: false,
                codeBlock: false,
                horizontalRule: false,
                strike: false,
                underline: false,
                link: {
                    openOnClick: false,
                    autolink: true,
                    defaultProtocol: "https",
                    protocols: ["mailto"],
                    isAllowedUri: (url) => linkAllowed(url),
                },
            }),
        ],
        content: value,
        editorProps: {
            attributes: {
                role: "textbox",
                "aria-multiline": "true",
                "aria-labelledby": labelledBy,
                ...(lang ? { lang } : {}),
                class: cn(EDITOR_TEXT, "outline-none"),
            },
            handlePaste: (_view, event) => {
                const text = event.clipboardData?.getData("text/plain");
                if (!text) return true;
                editorRef.current?.commands.insertContent(pastedParagraphs(text));
                return true;
            },
            // Dropped content would bring its formatting (and images) along
            handleDrop: () => true,
        },
        onUpdate: ({ editor: current }) => {
            const html = current.isEmpty ? "" : current.getHTML();
            shown.current = original && html === asWritten(current, original) ? original : html;
            onChange(shown.current);
        },
    });
    useEffect(() => {
        editorRef.current = editor;
    }, [editor]);
    useEffect(() => {
        if (value === shown.current) return;
        shown.current = value;
        // A save gives the same text back, cleaned: the caret stays
        if (asWritten(editor, value) === editor.getHTML()) return;
        // Not a step to undo: it would bring back a text that is no longer the kept one
        editor.chain().setMeta("addToHistory", false).setContent(value, { emitUpdate: false }).run();
    }, [editor, value]);
    useImperativeHandle(
        ref,
        () => ({
            focus: () => void editor.commands.focus(),
            copy: async () => {
                const ok = await copyFormats({
                    "text/html": editor.getHTML(),
                    "text/plain": editor.getText({ blockSeparator: "\n\n" }),
                });
                if (!ok) editor.chain().focus().selectAll().run();
                return ok;
            },
        }),
        [editor],
    );

    return (
        <div
            className={cn(
                EDITOR_BOX,
                "focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50",
                disabled && "opacity-60",
                className,
            )}>
            <Toolbar editor={editor} disabled={disabled} />
            <EditorContent editor={editor} />
        </div>
    );
}

type ToolbarButton = { key: "heading2" | "heading3" | "bold" | "italic" | "bulletList" | "orderedList"; icon: LucideIcon };

const BUTTONS: readonly ToolbarButton[] = [
    { key: "heading2", icon: Heading2Icon },
    { key: "heading3", icon: Heading3Icon },
    { key: "bold", icon: BoldIcon },
    { key: "italic", icon: ItalicIcon },
    { key: "bulletList", icon: ListIcon },
    { key: "orderedList", icon: ListOrderedIcon },
];

function run(editor: Editor, key: ToolbarButton["key"]) {
    const chain = editor.chain().focus();
    if (key === "heading2") chain.toggleHeading({ level: 2 }).run();
    else if (key === "heading3") chain.toggleHeading({ level: 3 }).run();
    else if (key === "bold") chain.toggleBold().run();
    else if (key === "italic") chain.toggleItalic().run();
    else if (key === "bulletList") chain.toggleBulletList().run();
    else chain.toggleOrderedList().run();
}

function Toolbar({ editor, disabled }: { editor: Editor; disabled: boolean }) {
    const t = useTranslations("RichTextEditor");
    const active = useEditorState({
        editor,
        selector: ({ editor: current }) => ({
            heading2: current.isActive("heading", { level: 2 }),
            heading3: current.isActive("heading", { level: 3 }),
            bold: current.isActive("bold"),
            italic: current.isActive("italic"),
            bulletList: current.isActive("bulletList"),
            orderedList: current.isActive("orderedList"),
            link: current.isActive("link"),
        }),
    });

    return (
        <div role="toolbar" aria-label={t("toolbar")} className={EDITOR_TOOLBAR}>
            {BUTTONS.map(({ key, icon: Icon }) => (
                <Button
                    key={key}
                    type="button"
                    variant={active[key] ? "secondary" : "ghost"}
                    size="icon-sm"
                    aria-label={t(key)}
                    aria-pressed={active[key]}
                    disabled={disabled}
                    onClick={() => run(editor, key)}>
                    <Icon />
                </Button>
            ))}
            <LinkButton editor={editor} active={active.link} disabled={disabled} />
        </div>
    );
}

function LinkButton({ editor, active, disabled }: { editor: Editor; active: boolean; disabled: boolean }) {
    const t = useTranslations("RichTextEditor");
    const tCommon = useTranslations("Common");
    const [open, setOpen] = useState(false);
    const [href, setHref] = useState("");
    const inputId = useId();
    const inputRef = useRef<HTMLInputElement>(null);

    function openDialog() {
        setHref((editor.getAttributes("link").href as string | undefined) ?? "");
        setOpen(true);
    }

    function save(event: React.FormEvent) {
        event.preventDefault();
        const normalized = normalizeHref(href);
        const chain = editor.chain().focus().extendMarkRange("link");
        if (!normalized) chain.unsetLink().run();
        else if (editor.state.selection.empty && !active)
            chain.insertContent({ type: "text", text: href.trim(), marks: [{ type: "link", attrs: { href: normalized } }] }).run();
        else chain.setLink({ href: normalized }).run();
        setOpen(false);
    }

    return (
        <>
            <Button
                type="button"
                variant={active ? "secondary" : "ghost"}
                size="icon-sm"
                aria-label={t("link")}
                aria-pressed={active}
                disabled={disabled}
                onClick={openDialog}>
                <LinkIcon />
            </Button>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="sm:max-w-md" initialFocus={inputRef}>
                    <form method="post" onSubmit={save} className="flex flex-col gap-4">
                        <DialogHeader>
                            <DialogTitle>{t("linkTitle")}</DialogTitle>
                            <DialogDescription>{t("linkDescription")}</DialogDescription>
                        </DialogHeader>
                        <Field>
                            <FieldLabel htmlFor={inputId}>{t("linkAddress")}</FieldLabel>
                            <Input
                                ref={inputRef}
                                id={inputId}
                                value={href}
                                onChange={(event) => setHref(event.target.value)}
                                inputMode="url"
                                spellCheck={false}
                                placeholder={t("linkPlaceholder")}
                            />
                        </Field>
                        <DialogFooter>
                            {active && (
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() => {
                                        editor.chain().focus().extendMarkRange("link").unsetLink().run();
                                        setOpen(false);
                                    }}>
                                    {t("linkRemove")}
                                </Button>
                            )}
                            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                                {tCommon("cancel")}
                            </Button>
                            <Button type="submit">{t("linkSave")}</Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    );
}
