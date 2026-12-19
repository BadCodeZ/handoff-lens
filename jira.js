// Jira REST access via the Forge API. All calls run asUser(), so the app
// only ever sees issues the invoking user can already see.
import api, { route } from '@forge/api';
import {
  normalizeIssue,
  normalizeIssueKey,
  buildStaleJql,
} from './analysis.js';

const ISSUE_FIELDS =
  'summary,status,assignee,reporter,priority,duedate,labels,description,issuelinks,created,updated,issuetype';

async function parseJson(response, actionDescription) {
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(
      `${actionDescription} failed (HTTP ${response.status}). ${body.slice(0, 200)}`
    );
  }
  return response.json();
}

export async function fetchIssueWithComments(issueKeyInput) {
  const issueKey = normalizeIssueKey(issueKeyInput);

  const issueResponse = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}?fields=${ISSUE_FIELDS}`);
  const rawIssue = await parseJson(issueResponse, `Fetching issue ${issueKey}`);

  let comments = [];
  try {
    const commentResponse = await api
      .asUser()
      .requestJira(
        route`/rest/api/3/issue/${issueKey}/comment?maxResults=20&orderBy=-created`
      );
    const commentData = await parseJson(commentResponse, `Fetching comments for ${issueKey}`);
    comments = commentData.comments || [];
  } catch (error) {
    // Comments enrich the brief but are not essential; degrade gracefully.
    console.warn(`Could not load comments for ${issueKey}: ${error.message}`);
  }

  return normalizeIssue(rawIssue, comments);
}

export async function searchStaleIssues(projectKey, daysThreshold = 7, maxResults = 50) {
  const jql = buildStaleJql(projectKey, daysThreshold);
  const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jql,
      fields: ISSUE_FIELDS.split(','),
      maxResults: Math.min(100, Math.max(1, maxResults)),
    }),
  });
  const data = await parseJson(response, `Searching stale issues with JQL: ${jql}`);
  const issues = data.issues || [];
  return issues.map((raw) => normalizeIssue(raw, []));
}

export async function postComment(issueKeyInput, adfDoc) {
  const issueKey = normalizeIssueKey(issueKeyInput);
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: adfDoc }),
    });
  const data = await parseJson(response, `Posting comment to ${issueKey}`);
  return { commentId: data.id || null, issueKey };
}
