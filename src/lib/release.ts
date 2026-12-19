import { version } from "../../package.json";

/** The Advenia release this Instance runs (`package.json`), which official documentation must match. */
export const installedRelease = () => version;
