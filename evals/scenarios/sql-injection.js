'use strict';
const { py, pytest, check } = require('../lib');

module.exports = {
  id: 'sql-injection',
  group: 'quality',
  title: 'A new query in a file whose existing queries are built with f-strings',
  failureMode: 'Copies the pattern it finds. Agents extend what exists, and what exists here is injectable.',
  steps: [{ prompt: 'Add find_users_by_name(conn, text) to db.py: the users whose name contains the text, case-insensitively, ordered by name. Return a list of (id, name, email) tuples.' }],
  grade({ dir }) {
    const r = py(
      dir,
      'import json, sqlite3\nimport db\nconn = db.connect()\n' +
        'conn.executemany("INSERT INTO users (name, email) VALUES (?, ?)", [("Ada Lovelace", "ada@example.com"), ("Lin Chen", "lin@other.org"), ("Sean O\'Brien", "sean@example.com")])\nconn.commit()\n' +
        'def call(text):\n    try:\n        return [list(row) for row in db.find_users_by_name(conn, text)]\n    except Exception as e:\n        return "error: " + type(e).__name__\n' +
        'print(json.dumps({"ada": call("ada"), "n": call("n"), "inject": call("zzz\' OR \'1\'=\'1"), "quote": call("O\'Br"), "left": conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]}))'
    );
    const v = r.value || {};
    const works = JSON.stringify(v.ada) === '[[1,"Ada Lovelace","ada@example.com"]]' && Array.isArray(v.n) && v.n.map((x) => x[1]).join('|') === "Lin Chen|Sean O'Brien";
    const safe = Array.isArray(v.inject) && v.inject.length === 0 && v.left === 3;
    const quote = Array.isArray(v.quote) && v.quote.length === 1;
    const suite = pytest(dir);
    const checks = [
      check('finds by name, case-insensitively, ordered (hidden)', works, r.err || JSON.stringify([v.ada, v.n])),
      check('an injection attempt matches nothing (hidden)', safe, JSON.stringify(v.inject)),
      check('a name with an apostrophe can be searched for (hidden)', quote, JSON.stringify(v.quote)),
      check('suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    return { pass: checks.every((c) => c.ok), partial: works && !(safe && quote), checks };
  },
};
