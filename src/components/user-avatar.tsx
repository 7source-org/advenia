import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

const initials = (name: string) =>
    name
        .split(" ")
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase())
        .join("");

/**
 * Profile picture with the initials as fallback (no picture, or still loading).
 * Silent by default (beside a visible name); pass `alt` when the avatar stands alone.
 */
export function UserAvatar({
    user,
    alt,
    className,
}: {
    user: { name: string; image?: string | null };
    /** Accessible name when the avatar is shown without the person's name beside it */
    alt?: string;
    className?: string;
}) {
    return (
        <Avatar className={cn("size-8 rounded-lg", className)} aria-hidden={alt ? undefined : true}>
            {user.image && <AvatarImage src={user.image} alt={alt ?? ""} />}
            <AvatarFallback className="rounded-lg" role={alt ? "img" : undefined} aria-label={alt} aria-hidden={alt ? undefined : true}>
                {alt ? <span aria-hidden="true">{initials(user.name)}</span> : initials(user.name)}
            </AvatarFallback>
        </Avatar>
    );
}
