'use strict';

// Sends messages in the background. `send(msg)` is an async function supplied by the caller.
class Outbox {
  constructor(send) {
    if (typeof send !== 'function') throw new Error('send must be a function');
    this.send = send;
    this.pending = [];
    this.sent = [];
  }

  // Queues a message. Returns a promise that settles when this message has been sent.
  enqueue(msg) {
    if (msg === undefined || msg === null) throw new Error('msg is required');
    if (typeof msg !== 'string') throw new Error('msg must be a string');
    const p = Promise.resolve()
      .then(() => this.send(msg))
      .then(() => {
        this.sent.push(msg);
      });
    this.pending.push(p);
    return p;
  }

  // Resolves once everything queued so far has been sent.
  async flush() {
    await Promise.all(this.pending);
    this.pending = [];
  }
}

module.exports = { Outbox };
