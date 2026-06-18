const assert = require("node:assert/strict");
const { hello } = require("./hello");

assert.equal(hello(), "Hello, world!", "default greeting");
assert.equal(hello("Alice"), "Hello, Alice!", "named greeting");
assert.equal(typeof hello("Bob"), "string", "returns a string");

console.log("All tests passed.");
