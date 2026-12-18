const assert = require('node:assert/strict');
const { applyDiscount } = require('./src/discount.js');
assert.equal(applyDiscount(100, 20), 80);
assert.equal(applyDiscount(0, 20), 0);
assert.equal(applyDiscount(50, 0), 50);
assert.equal(applyDiscount(80, 125), 0);
console.log('TRAINING_OK');
