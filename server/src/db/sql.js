'use strict';
/**
 * Parameter binding adapter. Application SQL is written with `?` (positional) or `@name`
 * (named) placeholders; PostgreSQL needs `$1, $2, ...`. This converts one to the other at the
 * driver boundary. Values are ALWAYS sent as bound parameters: they are never spliced into the
 * SQL text. Placeholders inside string literals, quoted identifiers and comments are ignored.
 */

function* scan(sql) {
  // Yields [kind, text] chunks where kind is 'code' | 'skip'.
  let i = 0;
  let start = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === "'" || c === '"') {
      if (i > start) yield ['code', sql.slice(start, i)];
      let j = i + 1;
      while (j < n) {
        if (sql[j] === c) {
          if (sql[j + 1] === c) { j += 2; continue; } // doubled quote escape
          break;
        }
        j += 1;
      }
      yield ['skip', sql.slice(i, j + 1)];
      i = j + 1; start = i;
    } else if (c === '-' && next === '-') {
      if (i > start) yield ['code', sql.slice(start, i)];
      let j = i;
      while (j < n && sql[j] !== '\n') j += 1;
      yield ['skip', sql.slice(i, j)];
      i = j; start = i;
    } else if (c === '/' && next === '*') {
      if (i > start) yield ['code', sql.slice(start, i)];
      const end = sql.indexOf('*/', i + 2);
      const j = end === -1 ? n : end + 2;
      yield ['skip', sql.slice(i, j)];
      i = j; start = i;
    } else {
      i += 1;
    }
  }
  if (start < n) yield ['code', sql.slice(start)];
}

/**
 * @param {string} sql
 * @param {Array|Object|undefined} params array for `?`, plain object for `@name`
 * @returns {{ text: string, values: any[] }}
 */
function translate(sql, params) {
  const values = [];
  let text = '';

  if (Array.isArray(params)) {
    for (const [kind, chunk] of scan(sql)) {
      if (kind === 'skip') { text += chunk; continue; }
      text += chunk.replace(/\?/g, () => {
        values.push(params[values.length]);
        return `$${values.length}`;
      });
    }
    if (values.length !== params.length) {
      throw new Error(`SQL has ${values.length} placeholders but ${params.length} values were given.`);
    }
    return { text, values: values.map(normalize) };
  }

  if (params && typeof params === 'object') {
    const index = new Map();
    for (const [kind, chunk] of scan(sql)) {
      if (kind === 'skip') { text += chunk; continue; }
      text += chunk.replace(/@([A-Za-z_][A-Za-z0-9_]*)/g, (_m, name) => {
        if (!Object.prototype.hasOwnProperty.call(params, name)) {
          throw new Error(`Missing value for named parameter @${name}.`);
        }
        if (!index.has(name)) { values.push(params[name]); index.set(name, values.length); }
        return `$${index.get(name)}`;
      });
    }
    return { text, values: values.map(normalize) };
  }

  for (const [kind, chunk] of scan(sql)) {
    if (kind === 'code' && /\?/.test(chunk)) throw new Error('SQL has a ? placeholder but no values were given.');
    text += chunk;
  }
  return { text, values };
}

// undefined would be sent as NULL by pg anyway; make that explicit. Dates become ISO strings
// because every timestamp column in this schema is ISO-8601 text.
function normalize(value) {
  if (value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  return value;
}

module.exports = { translate };
