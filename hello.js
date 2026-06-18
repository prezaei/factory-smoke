/**
 * Return a greeting string for the given name.
 *
 * @param {string} [name="world"] - The name to greet.
 * @returns {string} A greeting of the form "Hello, <name>!".
 */
function hello(name = "world") {
  return `Hello, ${name}!`;
}

module.exports = { hello };
