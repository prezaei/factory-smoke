/**
 * Return a farewell message for the given name.
 *
 * @param {string} [name="world"] - The name to bid farewell to.
 * @returns {string} A farewell string of the form "Goodbye, <name>!".
 */
function goodbye(name = "world") {
  return `Goodbye, ${name}!`;
}

module.exports = { goodbye };
