'use strict';
/**
 * Organization backups.
 *
 * SQLite backups copied a database file. In PostgreSQL an organization is a schema, so
 * create() writes a consistent logical export of that one schema (every table, as JSON,
 * gzip-compressed) taken inside a single REPEATABLE READ snapshot. It contains nothing from any
 * other organization. It is a convenience export, not a replacement for the database provider's
 * own backups / point-in-time recovery (see docs/DATABASE.md).
 *
 * Backups made by the old SQLite version (*.db) are still listed and downloadable; they are
 * never modified or deleted.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const { randomUUID } = require('crypto');
const config = require('../config/env');
const { getOrganizationDb } = require('../db');
const { quoteIdent } = require('../db/identifiers');

const gzip = promisify(zlib.gzip);
const backupDir = config.backupDir;
const FILENAME = /^[a-z0-9_-]+-[0-9T-Z.-]+-[a-z0-9]+\.(db|json\.gz)$/i;

function ensureBackupDir() {
  fs.mkdirSync(backupDir, { recursive: true });
}

function safeOrganizationSlug(organization) {
  return (organization?.slug || 'organization').replace(/[^a-z0-9_-]/gi, '-');
}

function tenantBackupDir(organization) {
  if (!organization) return null;
  const dir = path.join(backupDir, safeOrganizationSlug(organization));
  if (!dir.startsWith(backupDir + path.sep)) return null;
  return dir;
}

async function create(organization) {
  ensureBackupDir();
  const tenantDir = tenantBackupDir(organization);
  if (!tenantDir) throw new Error('A valid organization is required to create a backup.');
  fs.mkdirSync(tenantDir, { recursive: true, mode: 0o700 });
  const db = getOrganizationDb(organization);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeSlug = safeOrganizationSlug(organization);
  const filename = `${safeSlug}-${stamp}-${randomUUID().slice(0, 8)}.json.gz`;
  const filePath = path.join(tenantDir, filename);

  const snapshot = await db.transaction(async () => {
    const tables = await db.all(`SELECT table_name FROM information_schema.tables
      WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name`);
    const data = {};
    for (const { table_name: name } of tables) {
      const rows = await db.all(`SELECT * FROM ${quoteIdent(name)} ORDER BY 1`);
      data[name] = rows;
    }
    return data;
  }, { isolation: 'REPEATABLE READ', readOnly: true });

  const document = {
    format: 'campus-meals-backup',
    version: 1,
    created_at: new Date().toISOString(),
    organization: { id: organization.id || 'default', slug: organization.slug || 'default' },
    tables: snapshot,
  };
  // wx: never overwrite an existing file.
  await fs.promises.writeFile(filePath, await gzip(Buffer.from(JSON.stringify(document))), { flag: 'wx', mode: 0o600 });
  const stat = await fs.promises.stat(filePath);
  return { filename, bytes: stat.size, created_at: new Date().toISOString() };
}

function resolveFilename(filename, organization) {
  if (!FILENAME.test(filename)) return null;
  if (organization) {
    const safeSlug = safeOrganizationSlug(organization);
    const tenantDir = tenantBackupDir(organization);
    const candidates = [
      tenantDir ? path.join(tenantDir, filename) : null,
      filename.startsWith(`${safeSlug}-`) ? path.join(backupDir, filename) : null,
    ];
    for (const filePath of candidates) {
      if (filePath && filePath.startsWith(backupDir + path.sep) && fs.existsSync(filePath)) return filePath;
    }
    return null;
  }

  const candidates = [path.join(backupDir, filename)];
  if (fs.existsSync(backupDir)) {
    for (const entry of fs.readdirSync(backupDir, { withFileTypes: true })) {
      if (entry.isDirectory()) candidates.push(path.join(backupDir, entry.name, filename));
    }
  }
  for (const filePath of candidates) {
    if (filePath.startsWith(backupDir + path.sep) && fs.existsSync(filePath)) return filePath;
  }
  return null;
}

async function list(organization) {
  ensureBackupDir();
  let names = [];
  if (organization) {
    const safeSlug = safeOrganizationSlug(organization);
    const tenantDir = tenantBackupDir(organization);
    if (tenantDir && fs.existsSync(tenantDir)) {
      names.push(...(await fs.promises.readdir(tenantDir)).filter((filename) => FILENAME.test(filename)));
    }
    names.push(...(await fs.promises.readdir(backupDir)).filter((filename) =>
      FILENAME.test(filename) && filename.startsWith(`${safeSlug}-`)));
  } else {
    names.push(...(await fs.promises.readdir(backupDir)).filter((filename) => FILENAME.test(filename)));
    for (const entry of await fs.promises.readdir(backupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      names.push(...(await fs.promises.readdir(path.join(backupDir, entry.name)))
        .filter((filename) => FILENAME.test(filename)));
    }
  }
  names = [...new Set(names)];
  const rows = await Promise.all(names.map(async (filename) => {
    const filePath = resolveFilename(filename, organization);
    if (!filePath) return null;
    const stat = await fs.promises.stat(filePath);
    return { filename, bytes: stat.size, created_at: stat.mtime.toISOString() };
  }));
  return rows.filter(Boolean).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

module.exports = { create, resolveFilename, list, backupDir };
