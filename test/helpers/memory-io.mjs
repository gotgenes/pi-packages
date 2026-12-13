/**
 * An in-memory stand-in for `readFileSync`/`writeFileSync`.
 *
 * `files` is the tree after any writes, and `writes` names each path written,
 * in order, so a test can assert that an unchanged file was not rewritten.
 * Reading a path that is not in the tree throws an `ENOENT`-coded error, as
 * `readFileSync` does.
 *
 * @param {Record<string, Buffer>} tree
 */
export function memoryIo(tree) {
  const files = { ...tree };
  const writes = [];
  return {
    files,
    writes,
    /** @param {string} path */
    readFile: (path) => {
      if (!Object.hasOwn(files, path)) {
        throw Object.assign(
          new Error(`ENOENT: no such file or directory, open '${path}'`),
          { code: "ENOENT" },
        );
      }
      return files[path];
    },
    /**
     * @param {string} path
     * @param {string | Buffer} data
     */
    writeFile: (path, data) => {
      files[path] = Buffer.from(data, "utf8");
      writes.push(path);
    },
  };
}
