import { realpathSync } from "node:fs";
import * as os from "node:os";

/** The temp folder's real path: on macOS os.tmpdir() is under /var, a link to /private/var. */
export const tmpdir = () => realpathSync(os.tmpdir());
