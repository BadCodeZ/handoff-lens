// Resolver for the Jira issue panel (UI Kit frontend).
// Uses makeResolver from @forge/resolver v2, which returns the handler
// directly and works under both the Forge bundler and plain Node ESM.
import { makeResolver } from '@forge/resolver';
import { analyzeHandoff, buildHandoffBrief } from './lib/analysis.js';
import { buildBriefAdf } from './lib/adf.js';
import { fetchIssueWithComments, postComment } from './lib/jira.js';

function currentIssueKey(context) {
  const key = context?.extension?.issue?.key;
  if (!key) {
    throw new Error('No Jira issue found in context. Open Handoff Lens from an issue panel.');
  }
  return key;
}

export const handler = makeResolver({
  getAnalysis: async ({ context }) => {
    const issueKey = currentIssueKey(context);
    const issue = await fetchIssueWithComments(issueKey);
    const analysis = analyzeHandoff(issue);
    return {
      analysis,
      brief: buildHandoffBrief(analysis),
    };
  },

  postBrief: async ({ context }) => {
    const issueKey = currentIssueKey(context);
    const issue = await fetchIssueWithComments(issueKey);
    const analysis = analyzeHandoff(issue);
    const result = await postComment(issueKey, buildBriefAdf(analysis));
    return {
      ok: true,
      issueKey,
      commentId: result.commentId,
      score: analysis.score,
      grade: analysis.grade,
    };
  },
});
