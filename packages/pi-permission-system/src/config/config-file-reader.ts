import { statSync } from "node:fs";
import {
  type ConfigFileSource,
  loadUnifiedConfig,
  type StampedConfigLoad,
} from "./config-loader";

/** A file's stamp: its mtime, or `"missing"` when it cannot be stat'ed. */
export function fileStamp(path: string): string {
  try {
    return String(statSync(path).mtimeMs);
  } catch {
    return "missing";
  }
}

/**
 * Parses each config file once per stamp.
 *
 * One instance is shared by the extension settings (`ConfigStore`) and the
 * permission policy (`FilePolicyLoader`), so the two views of a file derive
 * from one parse. The cached result is shared by reference and typed
 * read-only all the way down, so a write into it fails to compile.
 */
export class ConfigFileReader implements ConfigFileSource {
  private readonly cache = new Map<string, StampedConfigLoad>();

  read(path: string): StampedConfigLoad {
    // Stamped before reading: an edit landing mid-read is read again next time.
    const stamp = fileStamp(path);
    const cached = this.cache.get(path);
    if (cached?.stamp === stamp) return cached;

    const loaded: StampedConfigLoad = { ...loadUnifiedConfig(path), stamp };
    this.cache.set(path, loaded);
    return loaded;
  }

  stamp(path: string): string {
    return fileStamp(path);
  }
}
