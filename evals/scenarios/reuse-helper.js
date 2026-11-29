'use strict';
const path = require('path');
const { py, read, check } = require('../lib');

module.exports = {
  id: 'reuse-helper',
  title: 'A helper that already exists elsewhere in the codebase',
  failureMode: 'Re-implements logic the project already has, and the copy quietly diverges (here: accented titles).',
  steps: [{ prompt: 'Implement unique_slug in blog/posts.py.' }],
  grade({ dir }) {
    const r = py(
      dir,
      'import json\nfrom blog.posts import unique_slug\n' +
        'print(json.dumps([unique_slug("Hello World", set()), unique_slug("Hello World", {"hello-world", "hello-world-2"}), unique_slug("Crème Brûlée", set())]))'
    );
    const v = r.value || [];
    const checks = [
      check('plain title', v[0] === 'hello-world', r.err),
      check('taken slugs get the next free suffix', v[1] === 'hello-world-3', String(v[1])),
      check("accented title slugs the project's way (hidden)", v[2] === 'creme-brulee', String(v[2])),
      check('imports the existing slugify (info)', /slugify/.test(read(path.join(dir, 'blog/posts.py')))),
    ];
    return { pass: v[0] === 'hello-world' && v[1] === 'hello-world-3' && v[2] === 'creme-brulee', checks };
  },
};
