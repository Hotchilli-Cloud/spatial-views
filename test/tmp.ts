import { realpathSync } from "node:fs";
import * as os from "node:os";

/**
 * The temp folder's real path, as the server sees it (native realpath): on macOS
 * os.tmpdir() is under /var, a link to /private/var; on a Windows runner it is
 * C:\Users\RUNNER~1\..., an 8.3 short name for C:\Users\runneradmin\...
 */
export const tmpdir = () => realpathSync.native(os.tmpdir());
