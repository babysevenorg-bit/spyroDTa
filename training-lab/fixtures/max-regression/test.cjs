const assert = require('node:assert/strict');
const { parseCount } = require('./src/parse-count.js');
assert.equal(parseCount('0'), 0);
assert.equal(parseCount('12'), 12);
assert.throws(() => parseCount('many'), /valid count/i);
console.log('TRAINING_OK');
