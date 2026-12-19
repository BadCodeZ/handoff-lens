import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeIssue,
  analyzeHandoff,
  buildHandoffBrief,
  buildStatusUpdate,
  rankStaleIssues,
  buildStaleJql,
  textFromAdf,
  hasAcceptanceCriteria,
  normalizeIssueKey,
  normalizeProjectKey,
} from '../src/lib/analysis.js';
import { buildBriefAdf } from '../src/lib/adf.js';

const NOW = new Date('2026-12-19T12:00:00Z');

function adfParagraph(text) {
  return {
    type: 'doc',
    version: 1,
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  };
}

function rawIssue(overrides = {}) {
  const fields = {
    summary: 'Fix checkout retry loop',
    issuetype: { name: 'Bug' },
    status: { name: 'In Progress', statusCategory: { key: 'indeterminate', name: 'In Progress' } },
    priority: { name: 'High' },
    assignee: { displayName: 'Ada Lovelace' },
    reporter: { displayName: 'Grace Hopper' },
    duedate: '2026-12-24',
    labels: ['payments'],
    description: adfParagraph(
      'Checkout retries forever when the gateway times out. Acceptance criteria: ' +
        'given a gateway timeout, when the user retries, then the order is charged once.'
    ),
    issuelinks: [],
    created: '2026-12-15T09:00:00.000Z',
    updated: '2026-12-19T08:00:00.000Z',
    ...overrides,
  };
  return { key: 'PAY-42', fields };
}

function comment(author, created, text) {
  return { author: { displayName: author }, created, body: adfParagraph(text) };
}

test('textFromAdf extracts nested text and mentions', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Hello ' },
          { type: 'mention', attrs: { text: 'Ada' } },
        ],
      },
      { type: 'paragraph', content: [{ type: 'text', text: 'Second line' }] },
    ],
  };
  const text = textFromAdf(doc);
  assert.match(text, /Hello @Ada/);
  assert.match(text, /Second line/);
  assert.equal(textFromAdf(null), '');
});

test('normalizeIssueKey validates and uppercases', () => {
  assert.equal(normalizeIssueKey(' pay-42 '), 'PAY-42');
  assert.throws(() => normalizeIssueKey('not a key'), /Invalid Jira issue key/);
  assert.throws(() => normalizeIssueKey('PAY-42; DROP'), /Invalid Jira issue key/);
});

test('normalizeProjectKey rejects JQL injection attempts', () => {
  assert.equal(normalizeProjectKey('pay'), 'PAY');
  assert.throws(() => normalizeProjectKey('PAY" OR project = "X'), /Invalid Jira project key/);
});

test('buildStaleJql clamps the day threshold', () => {
  assert.match(buildStaleJql('PAY', 7), /project = "PAY"/);
  assert.match(buildStaleJql('PAY', 7), /updated <= -7d/);
  assert.match(buildStaleJql('PAY', 99999), /updated <= -365d/);
  assert.match(buildStaleJql('PAY', 'abc'), /updated <= -7d/);
});

test('a healthy issue scores high with no gaps', () => {
  const issue = normalizeIssue(rawIssue(), [
    comment('Ada Lovelace', '2026-12-19T07:00:00.000Z', 'Reproduced locally; fix is in review.'),
  ]);
  const analysis = analyzeHandoff(issue, NOW);
  assert.equal(analysis.score, 100);
  assert.equal(analysis.grade, 'Ready to hand off');
  assert.deepEqual(analysis.gaps, []);
  assert.deepEqual(analysis.risks, []);
});

test('an unassigned, stale, blocked issue scores low and explains why', () => {
  const issue = normalizeIssue(
    rawIssue({
      assignee: null,
      duedate: null,
      labels: [],
      description: null,
      updated: '2026-12-01T09:00:00.000Z',
      created: '2026-11-20T09:00:00.000Z',
      issuelinks: [
        {
          type: { inward: 'is blocked by', outward: 'blocks' },
          inwardIssue: {
            key: 'PAY-7',
            fields: {
              summary: 'Gateway sandbox credentials',
              status: { name: 'To Do', statusCategory: { key: 'new', name: 'To Do' } },
            },
          },
        },
      ],
    }),
    []
  );
  const analysis = analyzeHandoff(issue, NOW);
  assert.ok(analysis.score < 40, `expected low score, got ${analysis.score}`);
  assert.equal(analysis.grade, 'Not ready');
  assert.equal(analysis.openBlockers.length, 1);
  assert.equal(analysis.openBlockers[0].key, 'PAY-7');
  assert.ok(analysis.gaps.some((gap) => /No assignee/.test(gap)));
  assert.ok(analysis.risks.some((risk) => /Blocked by PAY-7/.test(risk)));
  assert.ok(analysis.nextActions.length >= 3);
});

test('done blockers do not count as open blockers', () => {
  const issue = normalizeIssue(
    rawIssue({
      issuelinks: [
        {
          type: { inward: 'is blocked by', outward: 'blocks' },
          inwardIssue: {
            key: 'PAY-9',
            fields: {
              summary: 'Old dependency',
              status: { name: 'Done', statusCategory: { key: 'done', name: 'Done' } },
            },
          },
        },
      ],
    }),
    [comment('Ada Lovelace', '2026-12-19T07:00:00.000Z', 'Dependency shipped.')]
  );
  const analysis = analyzeHandoff(issue, NOW);
  assert.equal(analysis.openBlockers.length, 0);
  assert.equal(analysis.score, 100);
});

test('hasAcceptanceCriteria needs real content, not just length', () => {
  assert.equal(hasAcceptanceCriteria('short'), false);
  assert.equal(
    hasAcceptanceCriteria('This is a long description without any verifiable outcome stated anywhere in it at all.'),
    false
  );
  assert.equal(
    hasAcceptanceCriteria('Acceptance criteria: the export should finish within 30 seconds for 10k rows.'),
    true
  );
});

test('buildHandoffBrief contains score, blockers and next actions', () => {
  const issue = normalizeIssue(rawIssue({ assignee: null }), []);
  const analysis = analyzeHandoff(issue, NOW);
  const brief = buildHandoffBrief(analysis);
  assert.match(brief, /# Handoff brief: PAY-42/);
  assert.match(brief, /Handoff readiness:/);
  assert.match(brief, /Assign an owner before handing off/);
  assert.match(brief, /Generated by Handoff Lens/);
});

test('buildStatusUpdate is a single concise paragraph', () => {
  const issue = normalizeIssue(rawIssue(), [
    comment('Ada Lovelace', '2026-12-19T07:00:00.000Z', 'On it.'),
  ]);
  const update = buildStatusUpdate(analyzeHandoff(issue, NOW));
  assert.match(update, /^PAY-42 \(In Progress/);
  assert.ok(!update.includes('\n'));
  assert.match(update, /No open blockers/);
});

test('rankStaleIssues puts blocked high-priority work first', () => {
  const staleBlocked = normalizeIssue(
    rawIssue({
      updated: '2026-12-05T09:00:00.000Z',
      issuelinks: [
        {
          type: { inward: 'is blocked by', outward: 'blocks' },
          inwardIssue: {
            key: 'PAY-7',
            fields: {
              summary: 'Waiting on vendor',
              status: { name: 'To Do', statusCategory: { key: 'new', name: 'To Do' } },
            },
          },
        },
      ],
    }),
    []
  );
  staleBlocked.key = 'PAY-100';

  const freshLow = normalizeIssue(
    rawIssue({
      priority: { name: 'Low' },
      updated: '2026-12-18T09:00:00.000Z',
    }),
    []
  );
  freshLow.key = 'PAY-101';

  const ranked = rankStaleIssues([freshLow, staleBlocked], NOW, 10);
  assert.equal(ranked[0].key, 'PAY-100');
  assert.ok(ranked[0].reasons.some((reason) => /blocked by PAY-7/.test(reason)));
  assert.ok(ranked[0].riskScore > ranked[1].riskScore);
});

test('buildBriefAdf produces a valid ADF document shape', () => {
  const issue = normalizeIssue(rawIssue({ assignee: null }), []);
  const analysis = analyzeHandoff(issue, NOW);
  const doc = buildBriefAdf(analysis);
  assert.equal(doc.type, 'doc');
  assert.equal(doc.version, 1);
  assert.ok(Array.isArray(doc.content) && doc.content.length >= 5);
  const types = doc.content.map((node) => node.type);
  assert.ok(types.includes('heading'));
  assert.ok(types.includes('bulletList'));
  assert.ok(types.includes('orderedList'));
  // Every text node must carry a string, per ADF requirements.
  const walk = (node) => {
    if (node.type === 'text') assert.equal(typeof node.text, 'string');
    (node.content || []).forEach(walk);
  };
  walk(doc);
});
