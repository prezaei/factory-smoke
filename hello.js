/**
 * Return a greeting string.
 *
 * @param {string} [name="World"] - The name to greet.
 * @returns {string} A greeting of the form "Hello, <name>!".
 */
function hello(name = "World") {
  return `Hello, ${name}!`;
}

module.exports = { hello };
