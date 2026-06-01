const { test } = require("node:test");
const assert = require("node:assert/strict");
const { goodbye } = require("./goodbye");

test("goodbye() with no args returns default message", () => {
  assert.equal(goodbye(), "Goodbye, world!");
});

test("goodbye() with a name returns personalized message", () => {
  assert.equal(goodbye("Alice"), "Goodbye, Alice!");
});

test("goodbye() returns a string", () => {
  assert.equal(typeof goodbye("Bob"), "string");
});
