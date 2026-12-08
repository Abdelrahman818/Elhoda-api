const ORDER_STATUSES = ['pending', 'in delivery', 'completed', 'cancelled'];
const PAYMENT_STATUSES = ['paid', 'unpaid', 'refunded'];

const ORDER_STATUS_TRANSITIONS = {
  pending: ['in delivery', 'cancelled'],
  'in delivery': ['completed', 'cancelled'],
  completed: [],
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
