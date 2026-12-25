"use client";

import dynamic from "next/dynamic";

/**
 * The administrator's screen in a file of its own, so that an editor, whose page may show either screen, does not download it.
 * It is still rendered on the server. Only a client component splits code this way. Its buttons answer a moment after the page
 * does, so a page that is always the administrator's imports the screen itself.
 */
export const AdministratorKnowledge = dynamic(() =>
    import("./administrator-knowledge").then(({ AdministratorKnowledge }) => AdministratorKnowledge),
);
