import { statSync } from "node:fs";

/** A file's stamp: its mtime, or `"missing"` when it cannot be stat'ed. */
export function fileStamp(path: string): string {
  try {
    return String(statSync(path).mtimeMs);
  } catch {
    return "missing";
  }
}
