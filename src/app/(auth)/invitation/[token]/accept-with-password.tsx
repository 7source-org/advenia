"use client";

import dynamic from "next/dynamic";

/**
 * The form in a file of its own: the other three cases need a button or a link, and do not download it. It is still rendered
 * on the server. Only a client component splits code this way.
 */
export const AcceptWithPassword = dynamic(() =>
    import("./accept-with-password-form").then(({ AcceptWithPasswordForm }) => AcceptWithPasswordForm),
);
