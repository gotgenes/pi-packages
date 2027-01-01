import { realpathSync } from "node:fs";

/** Node versions before 22.18 and 24.2 lack import.meta.main. */
export function isMain(meta) {
  if (meta.main !== undefined) return meta.main;
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return entry === meta.filename || realpathSync(entry) === meta.filename;
  } catch {
    // An importer such as node -e need not have a file for argv[1].
    return false;
  }
}
