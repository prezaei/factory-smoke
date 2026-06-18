'use strict';

/**
 * Return a farewell message for the given name.
 *
 * @param {string} [name="World"] - The name to say goodbye to.
 * @returns {string} A farewell string of the form "Goodbye, <name>!".
 */
function goodbye(name = 'World') {
  return `Goodbye, ${name}!`;
}

module.exports = { goodbye };
