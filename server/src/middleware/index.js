'use strict';
const { ZodError } = require('zod');
const config = require('../config/env');
const auth = require('../services/auth');
const { AppError, unauthorized, forbidden, badRequest } = require('../utils/errors');
const { getSystemDb, getOrganizationDb, getDatabaseContext, runWithDatabase } = require('../db');
const { sha256 } = require('../utils/crypto');

const COOKIE = 'cm_sid';

/** Attach req.now. Tests may override it with X-Test-Now; production never can. */
function clock(req, _res, next) {
  req.now = new Date();
  const override = req.get('X-Test-Now');
  if (config.allowClockOverride && override) {
    const d = new Date(override);
    if (!Number.isNaN(d.getTime())) req.now = d;
  }
  next();
}

function authenticate(req, _res, next) {
  const context = getDatabaseContext();
  req.user = context?.organization && !context.organization.is_active
    ? null
    : auth.userFromSession(req.cookies[COOKIE], req.now);
  next();
}

function organizationContext(req, _res, next) {
  const registry = getSystemDb();
  if (req.path === '/auth/organizations') {
    return runWithDatabase(registry, { platform: false, organization: null }, next);
  }
  const token = req.cookies[COOKIE];
  const route = token && typeof token === 'string' && token.length <= 100
    ? registry.prepare('SELECT org_id FROM session_routes WHERE token_hash = ?').get(sha256(token))
    : null;

  if (route) {
    if (route.org_id === null) {
      const selectedSlug = req.get('X-Organization') || req.query?.organization_slug;
      if (selectedSlug && typeof selectedSlug !== 'string') {
        return next(badRequest('Select an active organization and try again.'));
      }
      if (!selectedSlug || selectedSlug === 'platform' || req.path.startsWith('/platform') || req.path.startsWith('/auth')) {
        return runWithDatabase(registry, { platform: true, organization: null }, next);
      }
      const selectedOrganization = registry.prepare('SELECT * FROM organizations WHERE slug = ? COLLATE NOCASE').get(selectedSlug);
      if (!selectedOrganization) return next(badRequest('Select an active organization and try again.'));
      return runWithDatabase(getOrganizationDb(selectedOrganization), { platform: true, organization: selectedOrganization }, next);
    }
    const organization = registry.prepare('SELECT * FROM organizations WHERE id = ?').get(route.org_id);
    if (!organization) return runWithDatabase(registry, { platform: false, organization: null }, next);
    return runWithDatabase(getOrganizationDb(organization), { platform: false, organization }, next);
  }

  const slug = req.body?.organization_slug || req.query?.organization_slug || req.get('X-Organization');
  if (slug === 'platform') return runWithDatabase(registry, { platform: true, organization: null }, next);
  if (slug) {
    const organization = registry.prepare('SELECT * FROM organizations WHERE slug = ? COLLATE NOCASE').get(String(slug));
    if (organization) return runWithDatabase(getOrganizationDb(organization), { platform: false, organization }, next);
    return next(badRequest('Select an active organization and try again.'));
  }

  const organization = registry.prepare("SELECT * FROM organizations WHERE id = 'default'").get();
  return runWithDatabase(getOrganizationDb(organization), { platform: false, organization }, next);
}

/**
 * CSRF defence for cookie auth: state-changing requests must carry a custom header.
 * Browsers will not attach custom headers to cross-site form posts, and a cross-site
 * fetch with one needs a CORS preflight that this server never approves.
 */
function csrf(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-Requested-With') !== 'campus-meals') {
    return next(forbidden('Missing request header. Reload the page and try again.'));
  }
  return next();
}

function requireAuth(req, _res, next) {
  if (!req.user) return next(unauthorized());
  return next();
}

function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    const context = getDatabaseContext();
    if (roles.includes('SUPER_ADMIN')) {
      if (req.user.role !== 'SUPER_ADMIN' || context?.organization) return next(forbidden());
      return next();
    }

    if (req.user.role === 'SUPER_ADMIN' && context?.platform && context.organization
      && roles.some((role) => role === 'ADMIN' || role === 'STAFF')) return next();
    if (!roles.includes(req.user.role)) return next(forbidden());
    return next();
  };
}

function requirePermission(...permissions) {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (req.user.role === 'ADMIN' || req.user.role === 'SUPER_ADMIN') return next();
    if (req.user.role === 'STAFF' && permissions.includes('MEALS_SCAN')) return next();
    const granted = Array.isArray(req.user.permissions) ? req.user.permissions : [];
    if (permissions.every((permission) => granted.includes(permission))) return next();
    return next(forbidden('This account does not have permission for this action.'));
  };
}

/** Validate and replace req[part] with the parsed (typed, trimmed) value. */
function validate(schema, part = 'body') {
  return (req, _res, next) => {
    const result = schema.safeParse(req[part] ?? {});
    if (!result.success) return next(result.error);
    if (part === 'query') req.validQuery = result.data; // req.query is a getter in Express 5-compatible code
    else req[part] = result.data;
    return next();
  };
}

function formatZod(err) {
  const fields = {};
  for (const issue of err.issues) {
    const key = issue.path.join('.') || '_';
    if (!fields[key]) fields[key] = issue.message;
  }
  return fields;
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  if (err instanceof ZodError) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Some fields need attention.', fields: formatZod(err) } });
  }
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err && typeof err.code === 'string' && err.code.startsWith('SQLITE_CONSTRAINT')) {
    return res.status(409).json({ error: { code: 'CONFLICT', message: 'This would create a duplicate or inconsistent record.' } });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Request body is not valid JSON.' } });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'TOO_LARGE', message: 'Request is too large.' } });
  }
  if (!config.isTest) console.error(err);
  return res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Something went wrong on the server.' } });
}

function notFoundApi(req, _res, next) {
  next(new AppError(404, 'NOT_FOUND', `No API route for ${req.method} ${req.originalUrl}`));
}

function idParam(name = 'id') {
  return (req, _res, next) => {
    const v = Number(req.params[name]);
    if (!Number.isInteger(v) || v <= 0) return next(badRequest(`Invalid ${name}.`));
    req.params[name] = v;
    return next();
  };
}

module.exports = {
  COOKIE, clock, organizationContext, authenticate, csrf, requireAuth, requireRole,
  requirePermission,
  validate, errorHandler, notFoundApi, idParam,
};
