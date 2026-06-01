const { hello } = require("./hello");
const assert = require("node:assert/strict");

assert.equal(hello(), "Hello, World!");
assert.equal(hello("Alice"), "Hello, Alice!");
assert.equal(typeof hello(), "string");

console.log("All tests passed.");
