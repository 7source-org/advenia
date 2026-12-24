import { useLayoutEffect, useRef, useState } from "react";
import { useStableActions } from "./use-stable-actions";

/** How far from its end, in pixels, a scrolling area still follows what is added there */
const near = 48;

/**
 * Keeps a scrolling `area` at its end while its `content` grows, unless the person scrolled back to read: then it stays
 * where it is (`away`) until they return there or `toEnd` runs. It moves only the area's own scroll, once a frame.
 */
export function useFollowEnd() {
    const area = useRef<HTMLDivElement>(null);
    const content = useRef<HTMLDivElement>(null);
    const [away, setAway] = useState(false);
    const following = useRef(true);
    const top = useRef(0);
    useLayoutEffect(() => {
        const scroll = () => {
            if (following.current && area.current) area.current.scrollTop = area.current.scrollHeight;
        };
        scroll();
        // The area itself changes too: the field below it grows with its text, and a phone's keyboard opens
        const observer = new ResizeObserver(scroll);
        for (const { current } of [area, content]) if (current) observer.observe(current);
        return () => observer.disconnect();
    }, []);
    const { toEnd, onScroll } = useStableActions({
        toEnd() {
            following.current = true;
            setAway(false);
            if (area.current) area.current.scrollTop = area.current.scrollHeight;
        },
        onScroll() {
            const { scrollTop, scrollHeight, clientHeight } = area.current!;
            if (scrollHeight - scrollTop - clientHeight <= near) following.current = true;
            // Content that has just arrived also leaves the end far away: only going back stops following it
            else if (scrollTop < top.current) following.current = false;
            top.current = scrollTop;
            setAway(!following.current);
        },
    });
    return { area, content, away, toEnd, onScroll };
}
