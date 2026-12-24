'use strict';

/** Settings every organization starts with. Stored as JSON text in the `settings` table. */
const DEFAULT_SETTINGS = {
  institution_name: 'University Dining Services',
  academic_year: '2026/2027',
  timezone: 'Africa/Kigali',
  currency: 'RWF',
  meal_windows: {
    LUNCH: { start: '11:00', end: '14:00', enabled: true },
    DINNER: { start: '18:00', end: '21:00', enabled: true },
  },
  default_due_day: 5,
  default_grace_days: 5,
  allow_partial_payment_meals: false,
  reminder_days_before_due: [3, 1],
  overdue_reminder_interval_days: 3,
  meal_confirmation_notifications: true,
  qr_token_valid_days: 365,
  scanner_locations: ['Main Cafeteria', 'Annex Dining Hall'],
};

const ROLES = [
  [1, 'ADMIN', 'Full administrative access'],
  [2, 'STAFF', 'Cafeteria staff: scan QR codes and serve meals'],
  [3, 'STUDENT', 'Student / client self-service'],
];

const DEFAULT_MEAL_PLANS = [
  ['FULL', 'Full board (lunch + dinner)', true, true, 30000],
  ['LUNCH', 'Lunch only', true, false, 18000],
  ['DINNER', 'Dinner only', false, true, 15000],
];

module.exports = { DEFAULT_SETTINGS, ROLES, DEFAULT_MEAL_PLANS };
