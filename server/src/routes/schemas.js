'use strict';
const { z } = require('zod');
const { isValidDate } = require('../utils/time');

const trimmed = (min, max) => z.string().trim().min(min).max(max);
const date = z.string().refine(isValidDate, 'Use a valid date (YYYY-MM-DD)');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
const phone = z.string().trim().regex(/^\+?[0-9 ]{9,16}$/, 'Enter a valid phone number, e.g. +250 788 123 456');
const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(120);
const password = z.string().min(8, 'Use at least 8 characters').max(128)
  .refine((p) => /[A-Za-z]/.test(p) && /[0-9]/.test(p), 'Use letters and at least one number');
const money = z.coerce.number().int('Whole RWF only').positive('Must be more than 0').max(10_000_000);
const optionalText = (max) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));
const reason = z.string().trim().min(3, 'Give a short reason (at least 3 characters)').max(300);
const page = z.coerce.number().int().min(1).max(10000).default(1);
const pageSize = z.coerce.number().int().min(1).max(200).default(25);
const blankToUndef = (schema) => z.preprocess((v) => (v === '' || v == null ? undefined : v), schema.optional());

// Photos are resized in the browser; cap the data URL at ~200 KB and only allow images.
const photo = z.string().max(280_000, 'Photo is too large (max ~200 KB after resizing)')
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Photo must be a PNG, JPEG or WebP image').optional().nullable();

const studentBase = z.object({
  full_name: trimmed(3, 100),
  student_number: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{4,20}$/, 'Letters, numbers and dashes only (4–20)'),
  phone,
  email,
  gender: z.enum(['MALE', 'FEMALE', 'OTHER', 'PREFER_NOT_TO_SAY']),
  faculty: trimmed(2, 80),
  program: trimmed(2, 100),
  year_of_study: z.coerce.number().int().min(1).max(7),
  registration_date: blankToUndef(date),
  meal_plan_id: z.coerce.number().int().positive('Choose a meal plan'),
  photo_data: photo,
  emergency_name: optionalText(100),
  emergency_phone: z.preprocess((v) => (v === '' ? null : v), phone.optional().nullable()),
});

module.exports = {
  z, date, month, phone, email, password, money, reason, page, pageSize, blankToUndef, optionalText,
  login: z.object({
    email, password: z.string().min(1, 'Enter your password').max(128),
    organization_slug: z.string().trim().min(1).max(80).optional(),
  }),
  register: studentBase.omit({ registration_date: true }).extend({
    year_of_study: z.coerce.number().int().min(1).max(4),
    password, organization_slug: z.string().trim().min(1).max(80).optional(),
  }),
  changePassword: z.object({ current_password: z.string().min(1).max(128), new_password: password }),
  forgotPassword: z.object({
    email,
    organization_slug: z.string().trim().min(1).max(80).optional(),
  }),
  resetPassword: z.object({
    token: z.string().trim().min(20).max(200),
    new_password: password,
    organization_slug: z.string().trim().min(1).max(80).optional(),
  }),
  twoFactorEnable: z.object({
    code: z.string().trim().regex(/^\d{6}$/),
  }),
  twoFactorVerify: z.object({
    challenge: z.string().trim().min(20).max(200),
    code: z.string().trim().regex(/^(\d{6}|[A-Z0-9]{8})$/),
  }),
  customRoleCreate: z.object({
    name: trimmed(2, 60),
    permissions: z.array(z.enum([
      'STUDENTS_MANAGE', 'PAYMENTS_MANAGE', 'MEALS_SCAN', 'ATTENDANCE_VIEW',
      'REPORTS_VIEW', 'NOTIFICATIONS_MANAGE', 'USERS_MANAGE', 'SETTINGS_MANAGE', 'AUDIT_VIEW',
    ])).max(20),
  }),
  studentCreate: studentBase.extend({ status: z.enum(['PENDING', 'APPROVED']).optional() }),
  studentUpdate: studentBase.partial().extend({ reason: z.string().trim().max(300).optional() }),
  studentStatus: z.object({ status: z.enum(['APPROVED', 'ACTIVE', 'INACTIVE', 'SUSPENDED', 'REJECTED']), reason: z.string().trim().max(300).optional() }),
  studentList: z.object({
    q: z.string().trim().max(100).optional(), faculty: blankToUndef(z.string().max(80)), program: blankToUndef(z.string().max(100)),
    status: blankToUndef(z.enum(['PENDING', 'APPROVED', 'ACTIVE', 'INACTIVE', 'SUSPENDED', 'REJECTED'])),
    paymentStatus: blankToUndef(z.enum(['PAID', 'PARTIALLY_PAID', 'UNPAID', 'OVERDUE', 'REFUNDED', 'NO_BILL'])),
    mealPlanId: blankToUndef(z.coerce.number().int()), year: blankToUndef(z.coerce.number().int().min(1).max(7)),
    month: blankToUndef(month), page, pageSize,
    sort: blankToUndef(z.enum(['name', 'student_number', 'faculty', 'registered', 'status', 'balance'])), dir: blankToUndef(z.enum(['asc', 'desc'])),
  }),
  profileUpdate: z.object({ phone: phone.optional(), emergency_name: optionalText(100), emergency_phone: z.preprocess((v) => (v === '' ? null : v), phone.optional().nullable()), photo_data: photo }),
  mealPlanCreate: z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,20}$/), name: trimmed(3, 60), includes_lunch: z.boolean(), includes_dinner: z.boolean(), monthly_fee: money }),
  mealPlanUpdate: z.object({ name: trimmed(3, 60).optional(), includes_lunch: z.boolean().optional(), includes_dinner: z.boolean().optional(),
    monthly_fee: z.coerce.number().int().min(0).max(10_000_000).optional(), is_active: z.boolean().optional(), reason: z.string().trim().max(300).optional() }),
  paymentPlanCreate: z.object({ month, title: z.string().trim().max(60).optional(), due_date: date, grace_days: z.coerce.number().int().min(0).max(31) }),
  paymentPlanUpdate: z.object({ title: trimmed(3, 60).optional(), due_date: date.optional(), grace_days: z.coerce.number().int().min(0).max(31).optional(), is_active: z.boolean().optional(), reason: z.string().trim().max(300).optional() }),
  subscriptionAdjust: z.object({ amount_due: z.coerce.number().int().min(0).max(10_000_000), reason }),
  paymentCreate: z.object({
    student_id: z.coerce.number().int().positive(), month, amount: money,
    method: z.enum(['CASH', 'MOBILE_MONEY', 'BANK_TRANSFER', 'CARD']),
    reference: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().regex(/^[A-Za-z0-9\-_/.]{4,40}$/, 'Reference: 4–40 letters, numbers, - _ / .').optional()),
    paid_on: date, notes: optionalText(300),
  }).superRefine((v, ctx) => {
    if (v.method !== 'CASH' && !v.reference) ctx.addIssue({ code: 'custom', path: ['reference'], message: 'A transaction reference is required for non-cash payments' });
  }),
  refund: z.object({ reason }),
  scan: z.object({ payload: z.string().max(200), meal_type: blankToUndef(z.enum(['LUNCH', 'DINNER'])), location: blankToUndef(z.string().trim().max(60)) }),
  userCreate: z.object({ full_name: trimmed(3, 100), email, phone: z.preprocess((v) => (v === '' ? undefined : v), phone.optional()),
    role: z.enum(['ADMIN', 'STAFF']), position: z.string().trim().max(60).optional(), location: z.string().trim().max(60).optional(),
    staff_number: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,20}$/).optional()),
    password: z.preprocess((v) => (v === '' ? undefined : v), password.optional()),
    custom_role_id: z.coerce.number().int().positive().optional().nullable(),
  }),
  userUpdate: z.object({ full_name: trimmed(3, 100).optional(), email: email.optional(), phone: z.preprocess((v) => (v === '' ? null : v), phone.optional().nullable()),
    role: z.enum(['ADMIN', 'STAFF']).optional(), position: z.string().trim().max(60).optional(), location: z.string().trim().max(60).optional().nullable(),
    is_active: z.boolean().optional(), reason: z.string().trim().max(300).optional(),
    custom_role_id: z.coerce.number().int().positive().optional().nullable(),
  }),
  organizationCreate: z.object({
    name: trimmed(2, 100),
    slug: z.string().trim().toLowerCase().min(3).max(80)
      .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, 'Use 3-80 lowercase letters, numbers or hyphens.'),
    admin_full_name: trimmed(3, 100),
    admin_email: email,
    admin_phone: z.preprocess((v) => (v === '' ? undefined : v), phone.optional()),
    admin_password: z.preprocess((v) => (v === '' ? undefined : v), password.optional()),
  }),
  organizationStatus: z.object({ is_active: z.boolean() }),
  organizationReset: z.object({ confirmation: z.string().trim().min(1).max(80), reason }),
  broadcast: z.object({ target: z.enum(['ALL_ACTIVE', 'UNPAID', 'STUDENT', 'STAFF']), month: month.optional(), student_id: z.coerce.number().int().positive().optional(),
    title: trimmed(3, 80), message: trimmed(3, 500), channels: z.array(z.enum(['IN_APP', 'SMS', 'EMAIL'])).min(1).default(['IN_APP']) })
    .superRefine((v, ctx) => {
      if (v.target === 'UNPAID' && !v.month) ctx.addIssue({ code: 'custom', path: ['month'], message: 'Choose the month' });
      if (v.target === 'STUDENT' && !v.student_id) ctx.addIssue({ code: 'custom', path: ['student_id'], message: 'Choose a student' });
    }),
  dateRange: z.object({ from: date, to: date }).refine((v) => v.from <= v.to, { message: '"From" must be on or before "To"', path: ['to'] }),
};
