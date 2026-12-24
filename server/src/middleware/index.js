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

async function authenticate(req, _res, next) {
  try {
    const context = getDatabaseContext();
    req.user = context?.organization && !context.organization.is_active
      ? null
      : await auth.userFromSession(req.cookies[COOKIE], req.now);
  } catch (error) {
    return next(error);
  }
  return next();
}

/**
 * Decide which organization (schema) this request belongs to, then run the rest of the request
 * with that schema's handle in AsyncLocalStorage. The organization always comes from the session
 * routing table or an explicit organization slug looked up in the registry; the schema name is
 * derived from the registry row's db_key, never from the slug itself.
 */
async function organizationContext(req, _res, next) {
  let target;
  try {
    target = await resolveTarget(req);
  } catch (error) {
    return next(error);
  }
  return runWithDatabase(target.database, target.context, next);
}

async function resolveTarget(req) {
  const registry = getSystemDb();
  const systemTarget = (platform) => ({ database: registry, context: { platform, organization: null } });
  const orgTarget = (organization, platform) => ({ database: getOrganizationDb(organization), context: { platform, organization } });

  if (req.path === '/auth/organizations') return systemTarget(false);
  const token = req.cookies[COOKIE];
  const route = token && typeof token === 'string' && token.length <= 100
    ? await registry.get('SELECT org_id FROM session_routes WHERE token_hash = ?', [sha256(token)])
    : null;

  if (route) {
    if (route.org_id === null) {
      const selectedSlug = req.get('X-Organization') || req.query?.organization_slug;
      if (selectedSlug && typeof selectedSlug !== 'string') {
        throw badRequest('Select an active organization and try again.');
      }
      if (!selectedSlug || selectedSlug === 'platform' || req.path.startsWith('/platform') || req.path.startsWith('/auth')) {
        return systemTarget(true);
      }
      const selectedOrganization = await registry.get('SELECT * FROM organizations WHERE lower(slug) = lower(?)', [selectedSlug]);
      if (!selectedOrganization) throw badRequest('Select an active organization and try again.');
      return orgTarget(selectedOrganization, true);
    }
    const organization = await registry.get('SELECT * FROM organizations WHERE id = ?', [route.org_id]);
    if (!organization) return systemTarget(false);
    return orgTarget(organization, false);
  }

  const slug = req.body?.organization_slug || req.query?.organization_slug || req.get('X-Organization');
  if (slug === 'platform') return systemTarget(true);
  if (slug) {
    const organization = await registry.get('SELECT * FROM organizations WHERE lower(slug) = lower(?)', [String(slug)]);
    if (organization) return orgTarget(organization, false);
    throw badRequest('Select an active organization and try again.');
  }

  const organization = await registry.get("SELECT * FROM organizations WHERE id = 'default'");
  return orgTarget(organization, false);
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
  // PostgreSQL SQLSTATE class 23 = integrity constraint violation (unique, foreign key, check, not null).
  if (err && typeof err.code === 'string' && /^23[0-9A-Z]{3}$/.test(err.code)) {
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
