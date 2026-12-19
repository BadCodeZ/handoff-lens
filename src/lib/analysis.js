// Handoff Lens — core analysis logic (pure functions, no Forge imports).
// Everything in this file is unit-testable with plain Node.js.

export const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]*-\d+$/;
export const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,9}$/;

const DAY_MS = 24 * 60 * 60 * 1000;

const ACCEPTANCE_HINTS = [
  'acceptance criteria',
  'given ',
  'when ',
  'then ',
  'should ',
  'must ',
  'definition of done',
  '验收',
  '完成标准',
];

export function isValidIssueKey(value) {
  return typeof value === 'string' && ISSUE_KEY_PATTERN.test(value.trim().toUpperCase());
}

export function normalizeIssueKey(value) {
  if (!isValidIssueKey(value)) {
    throw new Error(
      `Invalid Jira issue key: ${JSON.stringify(value)}. Expected a key like PROJ-123.`
    );
  }
  return value.trim().toUpperCase();
}

export function normalizeProjectKey(value) {
  const key = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!PROJECT_KEY_PATTERN.test(key)) {
    throw new Error(
      `Invalid Jira project key: ${JSON.stringify(value)}. Expected a key like PROJ.`
    );
  }
  return key;
}

// Recursively extract plain text from an Atlassian Document Format (ADF) node.
export function textFromAdf(node) {
  if (!node || typeof node !== 'object') return '';
  if (node.type === 'text') return node.text || '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'mention') return `@${node.attrs?.text || 'user'}`;
  const children = Array.isArray(node.content) ? node.content : [];
  const joined = children.map(textFromAdf).join('');
  if (['paragraph', 'heading', 'listItem', 'blockquote'].includes(node.type)) {
    return `${joined}\n`;
  }
  return joined;
}

function daysBetween(fromIso, now) {
  const from = new Date(fromIso).getTime();
  if (Number.isNaN(from)) return 0;
  return Math.max(0, Math.floor((now.getTime() - from) / DAY_MS));
}

function statusCategoryName(status) {
  return status?.statusCategory?.name || status?.name || 'Unknown';
}

function isDoneStatus(status) {
  const category = status?.statusCategory?.key;
  if (category) return category === 'done';
  return /done|resolved|closed|complete/i.test(status?.name || '');
}

// Convert a raw Jira REST issue (+ optional comments array) into the
// normalized shape the rest of the app works with.
export function normalizeIssue(raw, comments = []) {
  const fields = raw?.fields || {};
  const links = Array.isArray(fields.issuelinks) ? fields.issuelinks : [];

  const blockedBy = [];
  const blocks = [];
  const related = [];

  for (const link of links) {
    const type = link.type || {};
    if (link.inwardIssue) {
      const entry = {
        key: link.inwardIssue.key,
        summary: link.inwardIssue.fields?.summary || '',
        status: link.inwardIssue.fields?.status?.name || 'Unknown',
        done: isDoneStatus(link.inwardIssue.fields?.status),
        relation: type.inward || 'linked',
      };
      // "is blocked by" appears as the inward label on the blocked issue.
      if (/block/i.test(type.inward || '')) blockedBy.push(entry);
      else related.push(entry);
    }
    if (link.outwardIssue) {
      const entry = {
        key: link.outwardIssue.key,
        summary: link.outwardIssue.fields?.summary || '',
        status: link.outwardIssue.fields?.status?.name || 'Unknown',
        done: isDoneStatus(link.outwardIssue.fields?.status),
        relation: type.outward || 'linked',
      };
      if (/block/i.test(type.outward || '')) blocks.push(entry);
      else related.push(entry);
    }
  }

  const normalizedComments = (Array.isArray(comments) ? comments : [])
    .map((comment) => ({
      author: comment.author?.displayName || 'Unknown',
      created: comment.created || null,
      text: textFromAdf(comment.body).trim().replace(/\s+/g, ' '),
    }))
    .filter((comment) => comment.text.length > 0)
    .sort((a, b) => new Date(b.created || 0) - new Date(a.created || 0));

  return {
    key: raw?.key || '',
    summary: fields.summary || '(no summary)',
    issueType: fields.issuetype?.name || 'Issue',
    status: fields.status?.name || 'Unknown',
    statusCategory: statusCategoryName(fields.status),
    done: isDoneStatus(fields.status),
    priority: fields.priority?.name || 'Unspecified',
    assignee: fields.assignee?.displayName || null,
    reporter: fields.reporter?.displayName || null,
    dueDate: fields.duedate || null,
    labels: Array.isArray(fields.labels) ? fields.labels : [],
    descriptionText: textFromAdf(fields.description).trim(),
    created: fields.created || null,
    updated: fields.updated || null,
    blockedBy,
    blocks,
    related,
    comments: normalizedComments,
  };
}

export function hasAcceptanceCriteria(descriptionText) {
  const text = (descriptionText || '').toLowerCase();
  if (text.length < 40) return false;
  return ACCEPTANCE_HINTS.some((hint) => text.includes(hint));
}

function gradeForScore(score) {
  if (score >= 80) return 'Ready to hand off';
  if (score >= 60) return 'Mostly ready';
  if (score >= 40) return 'Risky handoff';
  return 'Not ready';
}

// Score how safe it is to hand this issue to another person right now.
// Returns the score plus every gap, risk and suggested next action found.
export function analyzeHandoff(issue, now = new Date()) {
  const gaps = [];
  const risks = [];
  const nextActions = [];
  let score = 100;

  const ageDays = daysBetween(issue.created, now);
  const staleDays = daysBetween(issue.updated, now);
  const openBlockers = issue.blockedBy.filter((blocker) => !blocker.done);
  const descriptionLength = issue.descriptionText.length;
  const acceptance = hasAcceptanceCriteria(issue.descriptionText);
  const highPriority = /highest|high/i.test(issue.priority);
  const inProgress = /progress|doing|review/i.test(issue.status);

  if (!issue.assignee) {
    score -= 20;
    gaps.push('No assignee — nobody currently owns this issue.');
    nextActions.push('Assign an owner before handing off.');
  }

  if (descriptionLength < 40) {
    score -= 15;
    gaps.push('Description is missing or too short to explain the work.');
    nextActions.push('Add a short description: goal, context, and what “done” looks like.');
  } else if (!acceptance) {
    score -= 10;
    gaps.push('No acceptance criteria detected in the description.');
    nextActions.push('Add acceptance criteria so the next owner can verify completion.');
  }

  if (!issue.dueDate) {
    score -= highPriority ? 10 : 5;
    gaps.push(
      highPriority
        ? 'High-priority issue has no due date.'
        : 'No due date set.'
    );
    nextActions.push('Set a due date so urgency survives the handoff.');
  }

  if (staleDays > 14) {
    score -= 15;
    risks.push(`No updates for ${staleDays} days — context may be stale.`);
    nextActions.push('Post a fresh status comment before handing off.');
  } else if (staleDays > 7) {
    score -= 8;
    risks.push(`No updates for ${staleDays} days.`);
    nextActions.push('Post a fresh status comment before handing off.');
  } else if (staleDays > 3) {
    score -= 3;
  }

  if (inProgress && staleDays > 7) {
    score -= 7;
    risks.push('Marked in progress but silent for over a week — work may be stuck.');
    nextActions.push('Confirm whether work is actually in progress or blocked.');
  }

  if (openBlockers.length > 0) {
    score -= Math.min(30, openBlockers.length * 15);
    for (const blocker of openBlockers) {
      risks.push(`Blocked by ${blocker.key} (${blocker.status}): ${blocker.summary}`);
    }
    nextActions.push('Escalate or re-sequence the open blockers listed above.');
  }

  if (issue.comments.length === 0 && ageDays > 3) {
    score -= 8;
    gaps.push('No discussion yet — decisions and dead ends are undocumented.');
    nextActions.push('Leave one comment capturing what has been tried so far.');
  }

  if (issue.labels.length === 0) {
    score -= 3;
    gaps.push('No labels — hard to route or report on.');
  }

  if (issue.done) {
    risks.push('Issue is already in a Done status; a handoff brief is usually unnecessary.');
  }

  score = Math.max(0, Math.min(100, score));

  return {
    key: issue.key,
    summary: issue.summary,
    issueType: issue.issueType,
    status: issue.status,
    priority: issue.priority,
    assignee: issue.assignee,
    reporter: issue.reporter,
    dueDate: issue.dueDate,
    labels: issue.labels,
    score,
    grade: gradeForScore(score),
    ageDays,
    staleDays,
    commentCount: issue.comments.length,
    openBlockers,
    blocks: issue.blocks,
    related: issue.related,
    recentComments: issue.comments.slice(0, 3).map((comment) => ({
      author: comment.author,
      created: comment.created,
      excerpt: comment.text.length > 200 ? `${comment.text.slice(0, 200)}…` : comment.text,
    })),
    gaps,
    risks,
    nextActions: [...new Set(nextActions)],
  };
}

export function buildHandoffBrief(analysis) {
  const lines = [];
  lines.push(`# Handoff brief: ${analysis.key} — ${analysis.summary}`);
  lines.push('');
  lines.push(
    `**Status:** ${analysis.status} · **Priority:** ${analysis.priority} · ` +
      `**Assignee:** ${analysis.assignee || 'Unassigned'} · ` +
      `**Due:** ${analysis.dueDate || 'Not set'}`
  );
  lines.push(
    `**Handoff readiness:** ${analysis.score}/100 (${analysis.grade}) · ` +
      `Open ${analysis.ageDays}d · Last update ${analysis.staleDays}d ago · ` +
      `${analysis.commentCount} comment(s)`
  );
  lines.push('');

  lines.push('## Where it stands');
  if (analysis.recentComments.length === 0) {
    lines.push('- No comments yet. Treat all context as living in the description only.');
  } else {
    for (const comment of analysis.recentComments) {
      lines.push(`- ${comment.author}: “${comment.excerpt}”`);
    }
  }
  lines.push('');

  lines.push('## Blockers');
  if (analysis.openBlockers.length === 0) {
    lines.push('- No open blockers detected from issue links.');
  } else {
    for (const blocker of analysis.openBlockers) {
      lines.push(`- ${blocker.key} (${blocker.status}): ${blocker.summary}`);
    }
  }
  if (analysis.blocks.length > 0) {
    lines.push(
      `- This issue blocks: ${analysis.blocks.map((item) => item.key).join(', ')}`
    );
  }
  lines.push('');

  lines.push('## Gaps to close before handoff');
  if (analysis.gaps.length === 0 && analysis.risks.length === 0) {
    lines.push('- None detected. This issue carries its own context well.');
  } else {
    for (const gap of analysis.gaps) lines.push(`- ${gap}`);
    for (const risk of analysis.risks) lines.push(`- Risk: ${risk}`);
  }
  lines.push('');

  lines.push('## Suggested next actions');
  if (analysis.nextActions.length === 0) {
    lines.push('- Pick up the issue and continue; no preparation gaps were found.');
  } else {
    analysis.nextActions.forEach((action, index) => {
      lines.push(`${index + 1}. ${action}`);
    });
  }
  lines.push('');
  lines.push('_Generated by Handoff Lens from live Jira data. Verify before acting._');

  return lines.join('\n');
}

export function buildStatusUpdate(analysis) {
  const blockerText =
    analysis.openBlockers.length > 0
      ? ` Blocked by ${analysis.openBlockers.map((b) => b.key).join(', ')}.`
      : ' No open blockers.';
  const next =
    analysis.nextActions.length > 0
      ? ` Next: ${analysis.nextActions[0]}`
      : ' Ready for the next owner to pick up.';
  return (
    `${analysis.key} (${analysis.status}, ${analysis.priority} priority, ` +
    `owner: ${analysis.assignee || 'unassigned'}): handoff readiness ` +
    `${analysis.score}/100 — ${analysis.grade.toLowerCase()}.` +
    `${blockerText}${next}`
  );
}

const PRIORITY_WEIGHT = { highest: 30, high: 20, medium: 10, low: 5, lowest: 2 };

// Rank stale / blocked issues so a team can triage the riskiest first.
export function rankStaleIssues(issues, now = new Date(), limit = 10) {
  return issues
    .map((issue) => {
      const staleDays = daysBetween(issue.updated, now);
      const openBlockers = issue.blockedBy.filter((blocker) => !blocker.done);
      const weight = PRIORITY_WEIGHT[(issue.priority || '').toLowerCase()] || 8;
      let riskScore = staleDays * 2 + weight;
      const reasons = [`${staleDays}d since last update`, `${issue.priority} priority`];
      if (openBlockers.length > 0) {
        riskScore += 25;
        reasons.push(`blocked by ${openBlockers.map((b) => b.key).join(', ')}`);
      }
      if (!issue.assignee) {
        riskScore += 15;
        reasons.push('unassigned');
      }
      if (!issue.dueDate && weight >= 20) {
        riskScore += 10;
        reasons.push('no due date');
      }
      return {
        key: issue.key,
        summary: issue.summary,
        status: issue.status,
        priority: issue.priority,
        assignee: issue.assignee,
        staleDays,
        riskScore,
        reasons,
      };
    })
    .sort((a, b) => b.riskScore - a.riskScore)
    .slice(0, Math.max(1, limit));
}

// Build a JQL query for stale, unfinished issues in a project.
// The project key is validated first, so this is safe from JQL injection.
export function buildStaleJql(projectKey, daysThreshold = 7) {
  const key = normalizeProjectKey(projectKey);
  const days = Number.isFinite(Number(daysThreshold))
    ? Math.min(365, Math.max(1, Math.floor(Number(daysThreshold))))
    : 7;
  return `project = "${key}" AND statusCategory != Done AND updated <= -${days}d ORDER BY updated ASC`;
}
