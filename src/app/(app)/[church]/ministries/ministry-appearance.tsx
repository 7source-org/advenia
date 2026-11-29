import {
    AudioLinesIcon,
    BabyIcon,
    BookHeartIcon,
    BookOpenIcon,
    CameraIcon,
    ChurchIcon,
    DoorOpenIcon,
    Flower2Icon,
    GlobeIcon,
    GraduationCapIcon,
    GuitarIcon,
    HandHeartIcon,
    HandHelpingIcon,
    HeartHandshakeIcon,
    HeartIcon,
    type LucideIcon,
    MegaphoneIcon,
    MicIcon,
    MusicIcon,
    SparklesIcon,
    StethoscopeIcon,
    TentIcon,
    UsersIcon,
    UtensilsIcon,
    VideoIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { MinistryColor, MinistryIcon } from "@/features/ministries/schemas";

// How a Ministry looks: its icon (a curated lucide icon) on a tile in its colour (a pair of theme tokens). The design
// system's MinistryCard tile (`adv-ministry__icon`), in the Ministry's colour.

export const MINISTRY_ICON_COMPONENTS: Record<MinistryIcon, LucideIcon> = {
    users: UsersIcon,
    "audio-lines": AudioLinesIcon,
    music: MusicIcon,
    "door-open": DoorOpenIcon,
    "book-open": BookOpenIcon,
    sparkles: SparklesIcon,
    "graduation-cap": GraduationCapIcon,
    "hand-helping": HandHelpingIcon,
    "heart-handshake": HeartHandshakeIcon,
    mic: MicIcon,
    guitar: GuitarIcon,
    video: VideoIcon,
    camera: CameraIcon,
    megaphone: MegaphoneIcon,
    baby: BabyIcon,
    "hand-heart": HandHeartIcon,
    heart: HeartIcon,
    "book-heart": BookHeartIcon,
    church: ChurchIcon,
    globe: GlobeIcon,
    tent: TentIcon,
    stethoscope: StethoscopeIcon,
    utensils: UtensilsIcon,
    "flower-2": Flower2Icon,
};

/** Soft background + ink of each colour (theme tokens `ministry-<key>-soft` / `-ink`, light and dark). */
export const MINISTRY_COLOR_CLASSES: Record<MinistryColor, string> = {
    red: "bg-ministry-red-soft text-ministry-red-ink",
    orange: "bg-ministry-orange-soft text-ministry-orange-ink",
    amber: "bg-ministry-amber-soft text-ministry-amber-ink",
    yellow: "bg-ministry-yellow-soft text-ministry-yellow-ink",
    lime: "bg-ministry-lime-soft text-ministry-lime-ink",
    green: "bg-ministry-green-soft text-ministry-green-ink",
    teal: "bg-ministry-teal-soft text-ministry-teal-ink",
    cyan: "bg-ministry-cyan-soft text-ministry-cyan-ink",
    sky: "bg-ministry-sky-soft text-ministry-sky-ink",
    blue: "bg-ministry-blue-soft text-ministry-blue-ink",
    indigo: "bg-ministry-indigo-soft text-ministry-indigo-ink",
    violet: "bg-ministry-violet-soft text-ministry-violet-ink",
    fuchsia: "bg-ministry-fuchsia-soft text-ministry-fuchsia-ink",
    rose: "bg-ministry-rose-soft text-ministry-rose-ink",
    slate: "bg-ministry-slate-soft text-ministry-slate-ink",
};

/** The Ministry's icon on its coloured tile (decorative: the name next to it says which Ministry it is). */
export function MinistryTile({ icon, color, size = "md" }: { icon: MinistryIcon; color: MinistryColor; size?: "sm" | "md" }) {
    const Icon = MINISTRY_ICON_COMPONENTS[icon];
    return (
        <span
            className={cn(
                "grid shrink-0 place-items-center",
                size === "md" ? "size-12 rounded-[1rem]" : "size-8 rounded-[0.625rem]",
                MINISTRY_COLOR_CLASSES[color],
            )}>
            <Icon aria-hidden className={size === "md" ? "size-6" : "size-4"} />
        </span>
    );
}

/**
 * A Ministry as a chip in its colour (the People list and a Person's Ministries tab): its name, `suffix` when given
 * ("(leader)"), and `action` (a remove button) at its end.
 */
export function MinistryChip({
    name,
    color,
    suffix,
    action,
}: {
    name: string;
    color: MinistryColor;
    suffix?: string;
    action?: React.ReactNode;
}) {
    return (
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", MINISTRY_COLOR_CLASSES[color])}>
            <span>
                {name}
                {suffix && <span className="ml-1 font-normal">{suffix}</span>}
            </span>
            {action}
        </span>
    );
}
