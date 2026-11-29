'use strict';

// An error with a stable machine-readable code, so callers can branch on err.code.
class OutboxError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'OutboxError';
    this.code = code;
  }
}

module.exports = { OutboxError };
