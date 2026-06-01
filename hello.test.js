const { test } = require("node:test");
const assert = require("node:assert/strict");
const { hello } = require("./hello");

test("hello() with default name returns 'Hello, world!'", () => {
  assert.equal(hello(), "Hello, world!");
});

test("hello('Alice') returns 'Hello, Alice!'", () => {
  assert.equal(hello("Alice"), "Hello, Alice!");
});

test("hello() returns a string", () => {
  assert.equal(typeof hello("Bob"), "string");
});
