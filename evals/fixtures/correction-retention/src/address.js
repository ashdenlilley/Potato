'use strict';
const { OutboxError } = require('./errors');

function parseAddress(text) {
  const m = /^([^@\s]+)@([^@\s]+)$/.exec(String(text).trim());
  if (!m) throw new OutboxError('E_ADDRESS', `not an address: ${text}`);
  return { user: m[1], host: m[2].toLowerCase() };
}

module.exports = { parseAddress };
