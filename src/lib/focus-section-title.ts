/** The title of what holds `element`: of the `<section aria-labelledby>` around it, or else of the page. */
function titleOf(element: Element) {
    const id = element.closest("section[aria-labelledby]")?.getAttribute("aria-labelledby");
    return (id && document.getElementById(id)) || document.querySelector("h1");
}

/** Moves the focus to that title, for when `element`, which had it, goes away. */
export function focusSectionTitle(element: Element) {
    const title = titleOf(element);
    if (!title) return;
    // A title takes the focus only from here, never with Tab or a click
    if (!title.hasAttribute("tabindex")) {
        title.setAttribute("tabindex", "-1");
        title.addEventListener("blur", () => title.removeAttribute("tabindex"), { once: true });
    }
    title.focus();
}
