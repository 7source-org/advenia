import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

const initials = (name: string) =>
    name
        .split(" ")
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase())
        .join("");

/** Profile picture with the initials as fallback (no picture, or still loading). */
export function UserAvatar({ user, className }: { user: { name: string; image?: string | null }; className?: string }) {
    return (
        <Avatar className={cn("size-8 rounded-lg", className)}>
            {user.image && <AvatarImage src={user.image} alt={user.name} />}
            <AvatarFallback className="rounded-lg">{initials(user.name)}</AvatarFallback>
        </Avatar>
    );
}
