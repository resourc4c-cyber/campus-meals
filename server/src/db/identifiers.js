'use strict';
/**
 * PostgreSQL schema names for the platform registry and for each organization.
 *
 * Schema names are built ONLY from server-controlled values: a fixed word for the registry and
 * the default organization, or the organization's random `db_key` UUID. They are never built
 * from a slug, a name, or any request input, and every name is validated and quoted before it
 * reaches SQL.
 */
const config = require('../config/env');

const SAFE_IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;
const UUID_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function assertSafeIdentifier(name) {
  if (typeof name !== 'string' || !SAFE_IDENTIFIER.test(name)) {
    throw new Error('Refusing to use an unsafe database identifier.');
  }
  return name;
}

/** Double-quote a validated identifier. Throws instead of escaping anything unexpected. */
function quoteIdent(name) {
  return `"${assertSafeIdentifier(name)}"`;
}

function platformSchema() {
  return assertSafeIdentifier(`${config.dbSchemaPrefix}platform`);
}

/** Schema for an organization row (`{ id, db_key }`); null/undefined/default => default organization. */
function organizationSchema(organization) {
  if (!organization || organization.db_key === 'default' || organization.id === 'default') {
    return assertSafeIdentifier(`${config.dbSchemaPrefix}org_default`);
  }
  const key = organization.db_key;
  if (typeof key !== 'string' || !UUID_KEY.test(key)) {
    throw new Error('Organization has an invalid database key.');
  }
  return assertSafeIdentifier(`${config.dbSchemaPrefix}org_${key.replace(/-/g, '')}`);
}

module.exports = { assertSafeIdentifier, quoteIdent, platformSchema, organizationSchema, SAFE_IDENTIFIER, UUID_KEY };
