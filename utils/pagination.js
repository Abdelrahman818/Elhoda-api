const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
const MAX_PAGE_NUMBER = 10000;
const MAX_SEARCH_LENGTH = 100;

function parseInteger(value, name, defaultValue, maximum) {
  if (value === undefined) return defaultValue;

  if (
    (typeof value !== 'string' && typeof value !== 'number') ||
    !/^[1-9]\d*$/.test(String(value))
  ) {
    const error = new Error(`${name} must be a positive integer`);
    error.statusCode = 400;
    throw error;
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > maximum) {
    const error = new Error(`${name} exceeds the supported maximum`);
    error.statusCode = 400;
    throw error;
  }

  return parsed;
}

function parsePagination(query = {}) {
  const page = parseInteger(query.page, 'page', 1, MAX_PAGE_NUMBER);
  const limit = parseInteger(query.limit, 'limit', DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
}

function applyPagination(query, pagination, sort) {
  return query
    .sort(sort)
    .skip(pagination.skip)
    .limit(pagination.limit + 1);
}

function createPage(items, pagination) {
  return {
    data: items.slice(0, pagination.limit),
    pagination: {
      page: pagination.page,
      limit: pagination.limit,
      hasMore: items.length > pagination.limit,
    },
  };
}

function escapeSearchTerm(value) {
  if (typeof value !== 'string') {
    const error = new Error('Search term must be text');
    error.statusCode = 400;
    throw error;
  }

  const term = value.trim();
  if (!term || term.length > MAX_SEARCH_LENGTH) {
    const error = new Error(`Search term must contain 1 to ${MAX_SEARCH_LENGTH} characters`);
    error.statusCode = 400;
    throw error;
  }

  return term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  parsePagination,
  applyPagination,
  createPage,
  escapeSearchTerm,
};
