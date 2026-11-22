import { cn } from "@/lib/utils";

type LogoProps = {
    appName: string;
    /** Only the symbol, without the name (collapsed sidebar, favicons, small spaces) */
    iconOnly?: boolean;
    className?: string;
};

/**
 * Brand of the app. Placeholder: the initial of the app name in a square.
 * Replace with the real logo of each project (inline SVG or next/image) and keep this API.
 */
export function Logo({ appName, iconOnly = false, className }: LogoProps) {
    return (
        <span className={cn("flex items-center gap-2", className)}>
            <span className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg bg-primary font-semibold text-primary-foreground">
                {appName.charAt(0).toUpperCase()}
            </span>
            {!iconOnly && <span className="truncate font-semibold">{appName}</span>}
        </span>
    );
}
