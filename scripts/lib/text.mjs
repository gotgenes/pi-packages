/**
 * @param {string} text
 * @returns {string}
 */
export function firstLine(text) {
  return text.split("\n")[0];
}

/**
 * @param {unknown} error
 * @returns {string}
 */
export function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}
