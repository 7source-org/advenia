/**
 * The chat's code, which the shell leaves out of every page until the Person approaches the assistant. Asked again, it
 * comes from memory; after a failure, from the network once more. `next/dynamic` would keep the failure.
 */
export const loadChat = () => import("./chat-on-demand");

/** Starts loading it before the click. A failure is told only once the Person asks for the chat. */
export const preloadChat = () => void loadChat().catch(() => undefined);
