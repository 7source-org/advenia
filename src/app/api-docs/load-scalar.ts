/** Scalar (a Vue app behind a React wrapper), which touches `window` as it loads: for the browser alone. */
export const loadScalar = () => import("@scalar/api-reference-react");
