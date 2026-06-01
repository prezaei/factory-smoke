'use strict';

const assert = require('node:assert/strict');
const { goodbye } = require('./greetings');

let passed = 0;
let failed = 0;

function test(description, fn) {
  try {
    fn();
    console.log(`  ✓ ${description}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${description}`);
    console.error(`    ${err.message}`);
    failed++;
  }
}

test('goodbye() returns "Goodbye, World!" by default', () => {
  assert.equal(goodbye(), 'Goodbye, World!');
});

test('goodbye("Alice") returns "Goodbye, Alice!"', () => {
  assert.equal(goodbye('Alice'), 'Goodbye, Alice!');
});

test('goodbye() returns a string', () => {
  assert.equal(typeof goodbye('Bob'), 'string');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
