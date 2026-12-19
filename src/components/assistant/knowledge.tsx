"use client";
import { useEffect, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import type { z } from "zod";
import type { categoryView, sourceView } from "@/features/assistant/schemas";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FileUpload } from "@/components/file-upload";
import { ConfirmDialog } from "@/components/confirm-dialog";

type Category = z.infer<typeof categoryView>;
type Source = z.infer<typeof sourceView>;
type Choice = { id: string; name: string };
type Item = Category | Source;
type Data = { sources: Source[]; categories: Category[] };
async function all<T>(url: string, signal?: AbortSignal) {
    const items: T[] = [];
    for (let page = 1; ; page++) {
        const response = await fetch(url + "?pageSize=100&page=" + page, { signal });
        if (!response.ok) throw Error();
        const { data, pagination } = await response.json();
        items.push(...data);
        if (!data.length || items.length >= pagination.total) return items;
    }
}
const collection = (item: Item) => ("categoryId" in item ? "sources" : "categories");

export function Knowledge({ churchId }: { churchId: string }) {
    const t = useTranslations("Knowledge");
    const errors = useTranslations("Errors");
    const locale = useLocale();
    const church = "/api/v1/churches/" + churchId;
    const root = church + "/assistant/knowledge/";
    const [data, setData] = useState<Data>();
    const [version, refresh] = useState(0);
    const [edit, setEdit] = useState<Item>();
    const [remove, setRemove] = useState<Item>();
    const [file, setFile] = useState<{ id: string; fileName: string }>();
    const [visibility, select] = useState<Source["visibility"]>("church");
    const [choices, setChoices] = useState<Choice[]>([]);
    const [answer, setAnswer] = useState("");
    const [busy, start] = useTransition();
    const source = edit && "categoryId" in edit ? edit : undefined;
    const category = edit && !("categoryId" in edit) ? edit : undefined;
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        Promise.all([all<Category>(root + "categories", signal), all<Source>(root + "sources", signal)])
            .then(([categories, sources]) => setData({ categories, sources }))
            .catch(() => {
                if (!signal.aborted) toast.error(errors("internal"));
            });
        return () => controller.abort();
    }, [root, version, errors]);
    useEffect(() => {
        if (visibility !== "persons" && visibility !== "ministries") return;
        const controller = new AbortController();
        all<Choice>(church + "/" + visibility, controller.signal)
            .then(setChoices)
            .catch(() => {
                if (!controller.signal.aborted) toast.error(errors("internal"));
            });
        return () => controller.abort();
    }, [church, visibility, errors]);
    function editing(item?: Item) {
        setEdit(item);
        setFile(undefined);
        select(item && "visibility" in item ? item.visibility : "church");
    }
    function submit(path: string, body?: object, item?: Item) {
        start(async () => {
            try {
                const response = await fetch(root + path + (item ? "/" + item.id : ""), {
                    method: !body ? "DELETE" : item ? "PATCH" : "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Accept-Language": locale,
                        ...(item && { "If-Match": '"' + Date.parse(item.updatedAt) + '"' }),
                    },
                    body: JSON.stringify(body),
                });
                if (!response.ok) {
                    const key = ("codes." + (await response.json()).error.code) as Parameters<typeof errors.has>[0];
                    toast.error(errors.has(key) ? errors(key) : errors("invalidData"));
                    return;
                }
                if (path === "preview") {
                    const result = await response.json();
                    setAnswer(
                        [
                            result.content,
                            ...result.blocks.flatMap((block: { items: { label: string; detail?: string }[] }) =>
                                block.items.map((i) => [i.label, i.detail].filter(Boolean).join(" · ")),
                            ),
                        ].join("\n"),
                    );
                    return;
                }
                editing();
                refresh((n) => n + 1);
                setAnswer("");
                toast.success(t("saved"));
            } catch {
                toast.error(errors("internal"));
            }
        });
    }
    function row(item: Item) {
        return (
            <div key={item.id} className="flex flex-wrap items-center gap-2 border-b py-2">
                <div className="min-w-0 flex-1 break-words">
                    {item.title}
                    {"status" in item && (
                        <p className="text-muted-foreground text-sm">
                            {[t(item.published ? "published" : "draft"), t(item.status), t(item.visibility)].join(" · ")}
                        </p>
                    )}
                </div>
                <Button variant="outline" onClick={() => editing(item)}>
                    {t("edit")}
                </Button>
                <Button variant="ghost" onClick={() => setRemove(item)}>
                    {t("remove")}
                </Button>
            </div>
        );
    }
    return (
        <Card className="max-w-2xl">
            <CardHeader>
                <CardTitle role="heading" aria-level={2}>
                    {t("title")}
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
                <fieldset disabled={busy} className="space-y-4">
                    {data?.categories.map(row)}
                    <form
                        method="post"
                        className="flex flex-wrap items-end gap-2"
                        key={category?.id ?? version}
                        onSubmit={(e) => {
                            e.preventDefault();
                            submit("categories", { title: new FormData(e.currentTarget).get("title") }, category);
                        }}>
                        <label className="grow">
                            {t("category")}
                            <Input name="title" required maxLength={160} defaultValue={category?.title} />
                        </label>
                        <Button type="submit">{t("newCategory")}</Button>
                        {category && (
                            <Button type="button" variant="outline" onClick={() => editing()}>
                                {t("cancel")}
                            </Button>
                        )}
                    </form>
                    {!!data?.categories.length && (
                        <>
                            <form
                                method="post"
                                className="grid gap-3 border-t pt-4"
                                key={source?.id ?? "new" + version}
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    const f = new FormData(e.currentTarget);
                                    const date = (name: string) => (f.get(name) ? new Date(f.get(name) + "Z").toISOString() : null);
                                    submit(
                                        "sources",
                                        {
                                            title: f.get("title"),
                                            categoryId: f.get("categoryId"),
                                            question: f.get("question") || null,
                                            text: f.get("text") || undefined,
                                            uploadId: file?.id,
                                            visibility,
                                            targets: f.getAll("targets"),
                                            priority: Number(f.get("priority")),
                                            startsAt: date("startsAt"),
                                            endsAt: date("endsAt"),
                                            published: f.has("published"),
                                        },
                                        source,
                                    );
                                }}>
                                <label>
                                    {t("source")}
                                    <Input required name="title" maxLength={160} defaultValue={source?.title} />
                                </label>
                                <label>
                                    {t("category")}
                                    <select
                                        className="bg-background block w-full rounded-md border p-2"
                                        name="categoryId"
                                        defaultValue={source?.categoryId}>
                                        {data.categories.map((c) => (
                                            <option key={c.id} value={c.id}>
                                                {c.title}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <label>
                                    {t("question")}
                                    <Input name="question" disabled={!!file} maxLength={500} defaultValue={source?.question ?? ""} />
                                </label>
                                <label>
                                    {t("text")}
                                    <Textarea name="text" maxLength={100000} disabled={!!file} defaultValue={source?.text ?? ""} />
                                </label>
                                <p className="text-muted-foreground text-sm">{t("file")}</p>
                                <FileUpload accept=".pdf,.docx,.txt,.md" onUploaded={setFile} />
                                {file && (
                                    <Button type="button" variant="outline" onClick={() => setFile(undefined)}>
                                        {file.fileName} {t("cancel")}
                                    </Button>
                                )}
                                <fieldset className="grid gap-2 sm:grid-cols-2">
                                    <legend className="font-medium">{t("visibility")}</legend>
                                    {(["church", "leaders", "administrators", "ministries", "persons"] as const).map((v) => (
                                        <label key={v}>
                                            <input
                                                type="radio"
                                                name="visibility"
                                                checked={visibility === v}
                                                onChange={() => {
                                                    setChoices([]);
                                                    select(v);
                                                }}
                                            />{" "}
                                            {t(v)}
                                        </label>
                                    ))}
                                </fieldset>
                                {(visibility === "ministries" || visibility === "persons") && (
                                    <div className="grid max-h-48 gap-1 overflow-auto">
                                        {choices.map((c) => (
                                            <label key={c.id}>
                                                <input
                                                    type="checkbox"
                                                    name="targets"
                                                    value={c.id}
                                                    defaultChecked={source?.targets?.includes(c.id)}
                                                />{" "}
                                                {c.name}
                                            </label>
                                        ))}
                                    </div>
                                )}
                                <div className="grid gap-3 sm:grid-cols-2">
                                    {(["startsAt", "endsAt"] as const).map((k) => (
                                        <label key={k}>
                                            {t(k)}
                                            <Input name={k} type="datetime-local" defaultValue={source?.[k]?.slice(0, 16)} />
                                        </label>
                                    ))}
                                </div>
                                <label>
                                    {t("priority")}
                                    <Input name="priority" type="number" min={0} max={100} defaultValue={source?.priority ?? 0} />
                                </label>
                                <label>
                                    <input type="checkbox" name="published" defaultChecked={source?.published} /> {t("published")}
                                </label>
                                <div className="flex gap-2">
                                    <Button type="submit">{t("newSource")}</Button>
                                    {source && (
                                        <Button type="button" variant="outline" onClick={() => editing()}>
                                            {t("cancel")}
                                        </Button>
                                    )}
                                </div>
                            </form>
                            {data.sources.map(row)}
                            <Button variant="outline" onClick={() => refresh((n) => n + 1)}>
                                {t("refresh")}
                            </Button>
                            <form
                                method="post"
                                className="grid gap-2 border-t pt-4"
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    const f = new FormData(e.currentTarget);
                                    setAnswer("");
                                    submit("preview", { question: f.get("question"), drafts: f.has("drafts") });
                                }}>
                                <label>
                                    {t("preview")}
                                    <Input name="question" required minLength={2} maxLength={500} />
                                </label>
                                <label>
                                    <input name="drafts" type="checkbox" defaultChecked /> {t("drafts")}
                                </label>
                                <Button type="submit" className="justify-self-start">
                                    {t("ask")}
                                </Button>
                                <p role="status" className="whitespace-pre-wrap">
                                    {answer}
                                </p>
                            </form>
                        </>
                    )}
                </fieldset>
                <ConfirmDialog
                    open={!!remove}
                    onOpenChange={() => setRemove(undefined)}
                    title={t("confirm")}
                    destructive
                    onConfirm={() => {
                        if (remove) submit(collection(remove), undefined, remove);
                    }}
                />
            </CardContent>
        </Card>
    );
}
