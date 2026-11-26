import { cn } from "@/lib/utils";
import { horizontalMark, smallSymbolMark } from "./brand-marks";

/** What the marks read — their accessible name too (WCAG 2.5.3: the name matches what is seen). A brand: not translated. */
const BRAND = "Advenia";

type LogoProps = {
    /** Only the symbol, without the name (favicons, small spaces) */
    iconOnly?: boolean;
    className?: string;
};

type Mark = { viewBox: string; paths: readonly string[] };

/** One of the brand marks in the theme's logo color (royal on light, white on dark: `--logo`). */
function BrandMark({ mark, className }: { mark: Mark; className: string }) {
    return (
        // An SVG has no intrinsic width from `height` alone: its viewBox's proportion gives it one
        <svg
            viewBox={mark.viewBox}
            fill="currentColor"
            aria-hidden
            style={{ aspectRatio: mark.viewBox.split(" ").slice(2).join(" / ") }}
            className={cn("shrink-0 text-logo", className)}>
            {mark.paths.map((d) => (
                <path key={d} d={d} />
            ))}
        </svg>
    );
}

/**
 * The Advenia logo (design system, logos.md): the horizontal logo — at 32 px high it keeps its 120 px minimum width —
 * and, in a collapsed sidebar or with `iconOnly`, the symbol framed for small sizes.
 */
export function Logo({ iconOnly = false, className }: LogoProps) {
    return (
        <span role="img" aria-label={BRAND} className={cn("flex items-center", className)}>
            {!iconOnly && <BrandMark mark={horizontalMark} className="h-8 w-auto group-data-[collapsible=icon]:hidden" />}
            <BrandMark mark={smallSymbolMark} className={cn("size-8", !iconOnly && "hidden group-data-[collapsible=icon]:block")} />
        </span>
    );
}
