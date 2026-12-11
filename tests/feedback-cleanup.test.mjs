import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isTestFeedback } from '../scripts/cleanup-test-feedback.mjs';

test('feedback cleanup selects standalone fixtures and preserves genuine reports quoting them', () => {
  for (const fixture of ['<script>', '<script>alert(1)</script>', '<img onerror>', '{{7_7}}', '<h1>HACKED</h1>', "' OR '1'='1", '\\<h1>HACKED\\</h1>']) {
    assert.equal(isTestFeedback(fixture), true);
    assert.equal(isTestFeedback('This lesson shows ' + fixture + ' incorrectly on my phone.'), false);
  }
});
