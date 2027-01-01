import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";

/** A dialog's fields while the code of its form arrives (`OnDemand`). */
export function FormSkeleton({ fields }: { fields: number }) {
    const t = useTranslations("Common");
    return (
        <div className="grid gap-5">
            <p role="status" className="sr-only">
                {t("loading")}
            </p>
            {Array.from({ length: fields }, (_, index) => (
                <div key={index} className="grid gap-2">
                    <Skeleton className="h-4 w-32" />
                    <Skeleton className="h-12 w-full" />
                </div>
            ))}
        </div>
    );
}
