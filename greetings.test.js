const { goodbye } = require("./greetings");

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

assert(goodbye() === "Goodbye, World!", "default name is World");
assert(goodbye("Alice") === "Goodbye, Alice!", "custom name");
assert(typeof goodbye("Bob") === "string", "returns a string");

console.log("All tests passed.");
