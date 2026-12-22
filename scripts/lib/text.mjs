/**
 * @param {string} text
 * @returns {string}
 */
export function firstLine(text) {
  return text.split("\n")[0];
}

/**
 * The first line with anything on it, trimmed, or `undefined` when every line
 * is blank.
 *
 * @param {string} text
 * @returns {string | undefined}
 */
export function firstNonBlankLine(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line !== "");
}

/**
 * @param {unknown} error
 * @returns {string}
 */
export function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * `1 test`, `2 tests`.
 *
 * @param {number} n
 * @param {string} noun
 * @returns {string}
 */
export function count(n, noun) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}
