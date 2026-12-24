'use strict';
// Pure unit tests: no database needed. Run with `npm run test:unit`.
process.env.NODE_ENV = 'test';
delete process.env.DB_SCHEMA_PREFIX;
process.env.TEST_DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgresql://u:p@127.0.0.1:5432/unit';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');

const { translate } = require('../src/db/sql');
const ids = require('../src/db/identifiers');
const conn = require('../src/db/connection');
const mw = require('../src/middleware');
const { createRouter } = require('../src/routes/helpers');
const { badRequest } = require('../src/utils/errors');

describe('SQL parameter binding adapter', () => {
  test('positional ? become $1..$n and values stay separate from the SQL text', () => {
    const r = translate('SELECT * FROM t WHERE a = ? AND b = ?', ["x'; DROP TABLE t; --", 2]);
    assert.equal(r.text, 'SELECT * FROM t WHERE a = $1 AND b = $2');
    assert.deepEqual(r.values, ["x'; DROP TABLE t; --", 2]);
  });
  test('named @params are numbered once and reused', () => {
    const r = translate('SELECT 1 WHERE a LIKE @q OR b LIKE @q LIMIT @limit', { q: '%x%', limit: 5, unused: 1 });
    assert.equal(r.text, 'SELECT 1 WHERE a LIKE $1 OR b LIKE $1 LIMIT $2');
    assert.deepEqual(r.values, ['%x%', 5]);
  });
  test('placeholders inside literals, quoted identifiers and comments are left alone', () => {
    const r = translate(`SELECT 'what?' AS "col?", 'it''s @here' -- trailing ? @comment
      , ? /* block ? */ FROM t`, [7]);
    assert.match(r.text, /'what\?' AS "col\?", 'it''s @here' -- trailing \? @comment/);
    assert.match(r.text, /, \$1 \/\* block \? \*\//);
    assert.deepEqual(r.values, [7]);
  });
  test('casts and jsonb-style colons are not mistaken for parameters', () => {
    const r = translate('SELECT ?::int, SUM((a = ?)::int)', [1, 2]);
    assert.equal(r.text, 'SELECT $1::int, SUM((a = $2)::int)');
  });
  test('count mismatches and missing named values fail loudly', () => {
    assert.throws(() => translate('SELECT ?, ?', [1]), /2 placeholders but 1/);
    assert.throws(() => translate('SELECT ?', [1, 2]), /1 placeholders but 2/);
    assert.throws(() => translate('SELECT @a', { b: 1 }), /Missing value for named parameter @a/);
    assert.throws(() => translate('SELECT ?'), /no values/);
  });
  test('undefined becomes NULL and dates become ISO strings', () => {
    const d = new Date('2026-09-08T10:00:00.000Z');
    assert.deepEqual(translate('SELECT ?, ?', [undefined, d]).values, [null, '2026-09-08T10:00:00.000Z']);
  });
});

describe('Schema identifiers', () => {
  const KEY = '123e4567-e89b-42d3-a456-426614174000';
  test('registry and default organization have fixed names', () => {
    assert.equal(ids.platformSchema(), 'platform');
    assert.equal(ids.organizationSchema(null), 'org_default');
    assert.equal(ids.organizationSchema({ id: 'default', db_key: 'default' }), 'org_default');
  });
  test('organization schema comes from db_key and never from the slug or name', () => {
    const name = ids.organizationSchema({ id: 'x', slug: 'acme"; DROP SCHEMA public; --', name: 'Acme', db_key: KEY });
    assert.equal(name, 'org_123e4567e89b42d3a456426614174000');
    assert.match(name, /^org_[0-9a-f]{32}$/);
  });
  test('anything that is not a UUID db_key is refused', () => {
    for (const bad of ['x"; DROP SCHEMA public CASCADE; --', '../etc', '', undefined, null, 42, KEY.toUpperCase(), `${KEY}x`, 'default2']) {
      assert.throws(() => ids.organizationSchema({ id: 'o', db_key: bad }), /invalid database key/, String(bad));
    }
  });
  test('quoteIdent only accepts plain lowercase identifiers', () => {
    assert.equal(ids.quoteIdent('org_default'), '"org_default"');
    for (const bad of ['a"b', 'a;b', 'A', '1a', 'a b', '', 'x'.repeat(64), 'public.users', null]) {
      assert.throws(() => ids.quoteIdent(bad), /unsafe database identifier/, String(bad));
    }
  });
});

describe('DATABASE_URL and TLS handling', () => {
  test('parses a URL with an encoded password and never exposes credentials in the description', () => {
    const url = 'postgresql://app_user:p%40ss%2Fw0rd%3F@db.example.com:6543/campus?sslmode=require';
    const p = conn.parseDatabaseUrl(url);
    assert.equal(p.user, 'app_user');
    assert.equal(p.password, 'p@ss/w0rd?');
    assert.equal(p.host, 'db.example.com');
    assert.equal(p.port, 6543);
    assert.equal(p.database, 'campus');
    const shown = conn.describeTarget(url);
    assert.equal(shown, 'db.example.com:6543/campus');
    assert.ok(!shown.includes('p%40ss') && !shown.includes('p@ss') && !shown.includes('app_user'));
  });
  test('rejects missing, malformed and non-postgres URLs with actionable messages', () => {
    assert.throws(() => conn.parseDatabaseUrl(''), /not set/);
    assert.throws(() => conn.parseDatabaseUrl('not a url'), /not a valid URL/);
    assert.throws(() => conn.parseDatabaseUrl('mysql://u:p@h/db'), /postgresql:\/\//);
    assert.throws(() => conn.parseDatabaseUrl('postgresql://u:p@h:5432/'), /name a database/);
  });
  test('TLS: explicit settings and sslmode in the URL', () => {
    const t = (url, opts) => conn.resolveSsl(conn.parseDatabaseUrl(url), opts);
    assert.equal(t('postgresql://u:p@h/db?sslmode=disable', { mode: 'auto', ca: '', isProd: true }), false);
    assert.deepEqual(t('postgresql://u:p@h/db?sslmode=require', { mode: 'auto', ca: '', isProd: false }), { rejectUnauthorized: true });
    assert.deepEqual(t('postgresql://u:p@h/db?sslmode=verify-full', { mode: 'auto', ca: '', isProd: false }), { rejectUnauthorized: true });
    assert.deepEqual(t('postgresql://u:p@h/db', { mode: 'no-verify', ca: '', isProd: true }), { rejectUnauthorized: false });
    assert.equal(t('postgresql://u:p@h/db?sslmode=require', { mode: 'disable', ca: '', isProd: true }), false, 'DATABASE_SSL wins over the URL');
    assert.throws(() => t('postgresql://u:p@h/db', { mode: 'bogus', ca: '', isProd: false }), /DATABASE_SSL must be one of/);
  });
  test('TLS: automatic mode verifies remote hosts in production and stays plain for local development', () => {
    const t = (url, isProd) => conn.resolveSsl(conn.parseDatabaseUrl(url), { mode: 'auto', ca: '', isProd });
    assert.deepEqual(t('postgresql://u:p@db.example.com/db', true), { rejectUnauthorized: true });
    assert.equal(t('postgresql://u:p@localhost/db', true), false);
    assert.equal(t('postgresql://u:p@127.0.0.1/db', true), false);
    assert.equal(t('postgresql://u:p@db.example.com/db', false), false);
  });
  test('a provider CA certificate can be supplied inline (with \\n escapes)', () => {
    const pem = '-----BEGIN CERTIFICATE-----\\nMIIB\\n-----END CERTIFICATE-----';
    const ssl = conn.resolveSsl(conn.parseDatabaseUrl('postgresql://u:p@h/db?sslmode=require'), { mode: 'auto', ca: pem, isProd: true });
    assert.equal(ssl.rejectUnauthorized, true);
    assert.match(ssl.ca, /BEGIN CERTIFICATE-----\nMIIB\n-----END/);
  });
  test('the pool config carries explicit TLS and no sslmode string', () => {
    const cfg = conn.buildPoolConfig('postgresql://u:secret@db.example.com/db?sslmode=require', { mode: 'auto', ca: '', isProd: true });
    assert.deepEqual(cfg.ssl, { rejectUnauthorized: true });
    assert.equal(cfg.password, 'secret');
    assert.equal(cfg.connectionString, undefined);
  });
  test('connection error hints never contain the password', () => {
    const secret = 'sup3r-s3cret';
    const errors = [
      Object.assign(new Error(`password authentication failed for user "u" ${secret}`), { code: '28P01' }),
      Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
      Object.assign(new Error('self-signed certificate in certificate chain'), { code: 'SELF_SIGNED_CERT_IN_CHAIN' }),
      new Error('The server does not support SSL connections'),
    ];
    const hints = errors.map(conn.describeConnectionError);
    for (const h of hints) assert.ok(!h.includes(secret), h);
    assert.match(hints[0], /Authentication failed/);
    assert.match(hints[2], /DATABASE_SSL_CA/);
    assert.match(hints[3], /DATABASE_SSL=disable/);
  });
});

describe('Express error handling for async code and PostgreSQL errors', () => {
  function appWith(register) {
    const app = express();
    const router = createRouter();
    register(router);
    app.use('/t', router);
    app.use(mw.errorHandler);
    return app;
  }
  test('a rejected async handler reaches the error handler instead of hanging', async () => {
    const app = appWith((r) => r.get('/boom', async () => { throw badRequest('nope'); }));
    const res = await request(app).get('/t/boom');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'BAD_REQUEST');
  });
  test('unexpected async failures become a generic 500 with no internals', async () => {
    const app = appWith((r) => r.get('/boom', async () => { throw new Error('secret internal detail'); }));
    const res = await request(app).get('/t/boom');
    assert.equal(res.status, 500);
    assert.equal(res.body.error.code, 'SERVER_ERROR');
    assert.ok(!JSON.stringify(res.body).includes('secret internal detail'));
  });
  test('async middleware and synchronous throws are forwarded too', async () => {
    const app = appWith((r) => {
      r.use(async (req, _res, next) => { if (req.query.mw) throw badRequest('from middleware'); next(); });
      r.get('/sync', () => { throw badRequest('sync'); });
      r.get('/ok', (_req, res) => res.json({ ok: true }));
    });
    assert.equal((await request(app).get('/t/ok?mw=1')).body.error.message, 'from middleware');
    assert.equal((await request(app).get('/t/sync')).status, 400);
    assert.equal((await request(app).get('/t/ok')).status, 200);
  });
  test('PostgreSQL integrity errors (class 23) map to 409; other database errors are hidden 500s', async () => {
    const run = (code) => request(appWith((r) => r.get('/e', async () => { throw Object.assign(new Error('db detail'), { code }); }))).get('/t/e');
    for (const code of ['23505', '23503', '23514', '23502']) {
      const res = await run(code);
      assert.equal(res.status, 409, code);
      assert.equal(res.body.error.code, 'CONFLICT');
      assert.ok(!JSON.stringify(res.body).includes('db detail'));
    }
    for (const code of ['42P01', '40P01', '08006', 'ECONNREFUSED']) assert.equal((await run(code)).status, 500, code);
  });
});

describe('Source guard: no SQLite left in the runtime', () => {
  const root = path.resolve(__dirname, '../src');
  const files = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p); else if (/\.(js|sql)$/.test(entry.name)) files.push(p);
    }
  }(root));
  const forbidden = [
    [/node:sqlite|better-sqlite3|DatabaseSync|require\(['"]sqlite/, 'SQLite driver'],
    [/\.prepare\(/, 'prepared-statement API of the old synchronous driver'],
    [/lastInsertRowid/, 'lastInsertRowid'],
    [/PRAGMA/i, 'PRAGMA'],
    [/COLLATE\s+NOCASE/i, 'COLLATE NOCASE'],
    [/strftime\s*\(/i, 'strftime'],
    [/INSERT\s+OR\s+(IGNORE|REPLACE)/i, 'INSERT OR IGNORE/REPLACE'],
    [/AUTOINCREMENT/i, 'AUTOINCREMENT'],
    [/\bGLOB\b/, 'GLOB'],
    [/require\(['"]pg-native|\bexecSync\b|\bspawnSync\b|child_process/, 'synchronous driver / subprocess workaround'],
  ];
  // The one-off importer reads the OLD SQLite files, so it alone may use the SQLite driver.
  const IMPORTER = path.join(root, 'db', 'import-sqlite.js');
  test('SQLite is referenced only by the one-off importer, and no runtime module loads the importer', () => {
    const offenders = files.filter((f) => f !== IMPORTER && /node:sqlite|DatabaseSync/.test(fs.readFileSync(f, 'utf8')));
    assert.deepEqual(offenders.map((f) => path.relative(root, f)), []);
    const loaders = files.filter((f) => f !== IMPORTER && /import-sqlite/.test(fs.readFileSync(f, 'utf8')));
    assert.deepEqual(loaders.map((f) => path.relative(root, f)), [], 'server startup must not depend on the importer');
  });
  test('no forbidden constructs in server/src', () => {
    const hits = [];
    for (const file of files.filter((f) => f !== IMPORTER)) {
      // Ignore comments so the documentation of what changed can still name the old constructs.
      const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|--).*$/gm, '');
      for (const [re, label] of forbidden) if (re.test(text)) hits.push(`${path.relative(root, file)}: ${label}`);
    }
    assert.deepEqual(hits, []);
  });
  test('every database call in services and routes is awaited, returned, or deliberately passed along', () => {
    const calls = /(?<![\w.])(?:getDb\(\)|getSystemDb\(\)|db|tenantDb|registry)\.(?:get|all|run|query|exec|transaction)\(/;
    const bad = [];
    for (const file of files.filter((f) => /services|routes/.test(f))) {
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (!calls.test(line) || /^\s*(\/\/|\*)/.test(line)) return;
        const before = line.slice(0, line.search(calls));
        const prev = (lines[i - 1] || '').trimEnd();
        const ok = /await\s+\(?\s*$/.test(before)                       // await db.get(...)
          || /return\s+([^;]*(\|\||\?\?)\s*)?$/.test(before)                // return db.get(...) / return x || db.get(...)  (caller awaits)
          || /=>\s*\(?$/.test(before)                                    // () => db.get(...)   (callee awaits / returns it)
          || /\(\s*$/.test(before)                                       // wrapped: foo(db.get(...))
          || (before.trim() === '' && /[\[,(]$/.test(prev));             // element of Promise.all([...]) / argument list
        if (!ok) bad.push(`${path.relative(root, file)}:${i + 1}: ${line.trim()}`);
      });
    }
    assert.deepEqual(bad, []);
  });
});
