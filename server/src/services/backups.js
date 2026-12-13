'use strict';
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const config = require('../config/env');
const { getOrganizationDb } = require('../db');

const backupDir = path.resolve(__dirname, '../../backups');

function ensureBackupDir() {
  fs.mkdirSync(backupDir, { recursive: true });
}

function create(organization) {
  ensureBackupDir();
  if (config.dbPath === ':memory:' || organization.db_key === 'memory') {
    throw new Error('Database backups are unavailable for in-memory test databases.');
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeSlug = (organization.slug || 'organization').replace(/[^a-z0-9_-]/gi, '-');
  const filename = `${safeSlug}-${stamp}-${randomUUID().slice(0, 8)}.db`;
  const filePath = path.join(backupDir, filename);
  const db = getOrganizationDb(organization);
  db.exec(`VACUUM INTO '${filePath.replace(/'/g, "''")}'`);
  const stat = fs.statSync(filePath);
  return { filename, bytes: stat.size, created_at: new Date().toISOString() };
}

function resolveFilename(filename) {
  if (!/^[a-z0-9_-]+-[0-9T-Z.-]+-[a-z0-9]+\.db$/i.test(filename)) return null;
  const filePath = path.join(backupDir, filename);
  if (!filePath.startsWith(backupDir + path.sep) || !fs.existsSync(filePath)) return null;
  return filePath;
}

function list() {
  ensureBackupDir();
  return fs.readdirSync(backupDir)
    .filter((filename) => /^[a-z0-9_-]+-[0-9T-Z.-]+-[a-z0-9]+\.db$/i.test(filename))
    .map((filename) => {
      const stat = fs.statSync(path.join(backupDir, filename));
      return { filename, bytes: stat.size, created_at: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

module.exports = { create, resolveFilename, list, backupDir };
