/**
 * Finds the title of what holds `element`: of the `<section aria-labelledby>` around it, or else of the page. Ask while the
 * element is there, and call the answer when the title is needed: a section gone by then leaves the title of the page.
 */
export function sectionTitleOf(element: Element) {
    const id = element.closest("section[aria-labelledby]")?.getAttribute("aria-labelledby");
    return (): HTMLElement | null => (id && document.getElementById(id)) || document.querySelector("h1");
}

/** The same title, able to take the focus until it loses it. */
export function focusableTitle(title: HTMLElement | null) {
    // A title takes the focus only from here, never with Tab or a click
    if (title && !title.hasAttribute("tabindex")) {
        title.setAttribute("tabindex", "-1");
        title.addEventListener("blur", () => title.removeAttribute("tabindex"), { once: true });
    }
    return title;
}

export function focusTitle(title: HTMLElement | null) {
    focusableTitle(title)?.focus();
}

/** Moves the focus to that title, for when `element`, which had it, goes away. */
export const focusSectionTitle = (element: Element) => focusTitle(sectionTitleOf(element)());
