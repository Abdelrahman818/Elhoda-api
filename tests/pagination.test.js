const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  parsePagination,
  createPage,
  escapeSearchTerm,
} = require('../utils/pagination');

test('pagination applies bounded defaults and calculates offsets', () => {
  assert.deepEqual(parsePagination({}), {
    page: 1,
    limit: DEFAULT_PAGE_SIZE,
    skip: 0,
  });
  assert.deepEqual(parsePagination({ page: '3', limit: '50' }), {
    page: 3,
    limit: 50,
    skip: 100,
  });
});

test('pagination rejects invalid and excessive page parameters', () => {
  for (const query of [
    { page: '0' },
    { page: '1.5' },
    { page: '10001' },
    { limit: '0' },
    { limit: String(MAX_PAGE_SIZE + 1) },
  ]) {
    assert.throws(() => parsePagination(query), { statusCode: 400 });
  }
});

test('search terms are bounded and escaped as literal text', () => {
  assert.equal(escapeSearchTerm(' linen.* '), 'linen\\.\\*');
  assert.throws(() => escapeSearchTerm('  '), { statusCode: 400 });
  assert.throws(() => escapeSearchTerm('x'.repeat(101)), { statusCode: 400 });
});

test('paged result signals another page without returning the look-ahead item', () => {
  assert.deepEqual(createPage([1, 2, 3], { page: 2, limit: 2 }), {
    data: [1, 2],
    pagination: { page: 2, limit: 2, hasMore: true },
  });
});
