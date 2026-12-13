const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'in delivery', 'cancelled'];
const PAYMENT_STATUSES = ['paid', 'unpaid', 'refunded'];

const ORDER_STATUS_TRANSITIONS = {
  pending: ['processing', 'cancelled'],
  processing: ['shipped', 'cancelled'],
  shipped: ['in delivery', 'cancelled'],
  'in delivery': ['cancelled'],
  cancelled: [],
};

const PAYMENT_STATUS_TRANSITIONS = {
  unpaid: ['paid'],
  paid: ['refunded'],
  refunded: [],
};

function isAllowedTransition(currentStatus, nextStatus, transitions) {
  return currentStatus === nextStatus || transitions[currentStatus]?.includes(nextStatus) === true;
}

module.exports = {
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  ORDER_STATUS_TRANSITIONS,
  PAYMENT_STATUS_TRANSITIONS,
  isAllowedTransition,
};
