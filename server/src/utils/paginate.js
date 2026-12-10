/**
 * Optional offset pagination for list endpoints. Without ?limit or ?page the
 * whole list is returned (existing clients keep working); with them, a page and
 * a `pagination` block: { total, limit, offset, page, pages, hasMore }.
 *
 *   ?limit=20&offset=40     or     ?limit=20&page=3
 */
const MAX_LIMIT = 100;

function paginate(list, query = {}) {
  const items = Array.isArray(list) ? list : [];
  const wants = query.limit !== undefined || query.page !== undefined || query.offset !== undefined;
  if (!wants) return { items, pagination: null };
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 20, 1), MAX_LIMIT);
  let offset = parseInt(query.offset, 10);
  if (!Number.isFinite(offset) || offset < 0) {
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    offset = (page - 1) * limit;
  }
  const total = items.length;
  return {
    items: items.slice(offset, offset + limit),
    pagination: {
      total,
      limit,
      offset,
      page: Math.floor(offset / limit) + 1,
      pages: Math.max(Math.ceil(total / limit), 1),
      hasMore: offset + limit < total
    }
  };
}

module.exports = { paginate, MAX_LIMIT };
