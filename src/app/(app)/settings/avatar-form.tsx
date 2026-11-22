"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { UserAvatar } from "@/components/user-avatar";
import { AVATAR_MAX_BYTES, AVATAR_MAX_SIZE_MB, AVATAR_TYPES } from "@/features/avatars/schemas";
import { removeAvatarAction, uploadAvatarAction } from "./actions";

export function AvatarForm({ user }: { user: { name: string; image: string | null } }) {
    const t = useTranslations("Settings");
    const tErrors = useTranslations("Errors.codes");
    const router = useRouter();
    const input = useRef<HTMLInputElement>(null);
    const [pending, startTransition] = useTransition();

    function upload(file: File | undefined) {
        if (!file) return;
        // Quick feedback before sending — the server checks again (by content, not by the declared type)
        if (file.size > AVATAR_MAX_BYTES) return toast.error(tErrors("FILE_TOO_LARGE"));
        if (!(AVATAR_TYPES as readonly string[]).includes(file.type)) return toast.error(tErrors("UNSUPPORTED_FILE_TYPE"));

        const formData = new FormData();
        formData.set("file", file);
        startTransition(async () => {
            const result = await uploadAvatarAction(formData);
            if (!result.ok) return void toast.error(result.error);
            toast.success(t("avatarSaved"));
            router.refresh();
        });
    }

    function remove() {
        startTransition(async () => {
            const result = await removeAvatarAction();
            if (!result.ok) return void toast.error(result.error);
            toast.success(t("avatarRemoved"));
            router.refresh();
        });
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t("avatarTitle")}</CardTitle>
                <CardDescription>{t("avatarDescription", { max: AVATAR_MAX_SIZE_MB })}</CardDescription>
            </CardHeader>
            <CardContent className="flex items-center gap-4">
                <UserAvatar user={user} className="size-16" />
                <input
                    ref={input}
                    type="file"
                    accept={AVATAR_TYPES.join(",")}
                    aria-label={t("uploadAvatar")}
                    className="hidden"
                    onChange={(event) => {
                        upload(event.target.files?.[0]);
                        event.target.value = ""; // choosing the same file again still triggers onChange
                    }}
                />
                <Button type="button" variant="outline" disabled={pending} onClick={() => input.current?.click()}>
                    {pending ? t("saving") : t("uploadAvatar")}
                </Button>
                {user.image && (
                    <Button type="button" variant="ghost" disabled={pending} onClick={remove}>
                        {t("removeAvatar")}
                    </Button>
                )}
            </CardContent>
        </Card>
    );
}
