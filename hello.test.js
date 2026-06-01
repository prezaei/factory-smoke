const { hello } = require("./hello");

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

assert(hello() === "Hello, world!", "default greeting");
assert(hello("Factory") === "Hello, Factory!", "named greeting");

console.log("All tests passed.");
