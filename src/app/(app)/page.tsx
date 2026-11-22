import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/auth";
import { env } from "@/lib/env";

export default async function HomePage() {
    const { user } = await requireSession();
    const t = await getTranslations("Home");

    return (
        <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">{env.NEXT_PUBLIC_APP_NAME}</h1>
            <p className="text-muted-foreground">{t("greeting", { name: user.name })}</p>
        </div>
    );
}
