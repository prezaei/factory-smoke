const { test } = require("node:test");
const assert = require("node:assert/strict");
const { hello } = require("./hello");

test("hello() returns default greeting", () => {
  assert.equal(hello(), "Hello, world!");
});

test("hello(name) returns personalised greeting", () => {
  assert.equal(hello("Alice"), "Hello, Alice!");
});
