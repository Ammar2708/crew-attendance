const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const source = fs.readFileSync(require.resolve('../src/lib/task-photo-errors.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
const exported = {};
new Function('exports', compiled.outputText)(exported);
const { photoSubmissionErrorMessage } = exported;

test('shows submission errors from Supabase and JavaScript', () => {
  assert.equal(photoSubmissionErrorMessage({ message: 'Task access denied.' }), 'Task access denied.');
  assert.equal(photoSubmissionErrorMessage(new Error('Network failed')), 'Network failed');
  assert.match(photoSubmissionErrorMessage(null), /Please try again/);
});
