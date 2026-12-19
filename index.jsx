import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Button,
  Heading,
  Inline,
  LoadingButton,
  SectionMessage,
  Stack,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';

function scoreAppearance(score) {
  if (score >= 80) return 'success';
  if (score >= 60) return 'information';
  if (score >= 40) return 'important';
  return 'danger';
}

function ListSection({ title, items, emptyText }) {
  return (
    <Stack space="space.050">
      <Heading size="small">{title}</Heading>
      {items.length === 0 ? (
        <Text>{emptyText}</Text>
      ) : (
        items.map((item, index) => <Text key={index}>• {item}</Text>)
      )}
    </Stack>
  );
}

const App = () => {
  const [analysis, setAnalysis] = useState(null);
  const [brief, setBrief] = useState('');
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [posting, setPosting] = useState(false);
  const [showBrief, setShowBrief] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await invoke('getAnalysis');
      setAnalysis(result.analysis);
      setBrief(result.brief);
    } catch (err) {
      setError(err.message || 'Could not analyze this issue.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const postBrief = async () => {
    setPosting(true);
    setError(null);
    setNotice(null);
    try {
      const result = await invoke('postBrief');
      setNotice(
        `Handoff brief posted to ${result.issueKey} (readiness ${result.score}/100).`
      );
    } catch (err) {
      setError(err.message || 'Could not post the handoff brief.');
    } finally {
      setPosting(false);
    }
  };

  if (loading) {
    return <Text>Analyzing handoff readiness…</Text>;
  }

  if (error && !analysis) {
    return (
      <Stack space="space.100">
        <SectionMessage appearance="error" title="Handoff Lens could not load">
          <Text>{error}</Text>
        </SectionMessage>
        <Button onClick={load}>Try again</Button>
      </Stack>
    );
  }

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Badge appearance={scoreAppearance(analysis.score)} max={100}>
          {analysis.score}
        </Badge>
        <Heading size="medium">{analysis.grade} (score / 100)</Heading>
      </Inline>

      <Text>
        {analysis.key} · {analysis.status} · {analysis.priority} priority ·{' '}
        {analysis.assignee || 'Unassigned'} · updated {analysis.staleDays}d ago ·{' '}
        {analysis.commentCount} comment(s)
      </Text>

      {notice && (
        <SectionMessage appearance="success" title="Done">
          <Text>{notice}</Text>
        </SectionMessage>
      )}
      {error && (
        <SectionMessage appearance="error" title="Something went wrong">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      <ListSection
        title="Open blockers"
        items={analysis.openBlockers.map(
          (blocker) => `${blocker.key} (${blocker.status}): ${blocker.summary}`
        )}
        emptyText="No open blockers detected from issue links."
      />

      <ListSection
        title="Gaps to close"
        items={[...analysis.gaps, ...analysis.risks.map((risk) => `Risk: ${risk}`)]}
        emptyText="None detected. This issue carries its own context well."
      />

      <ListSection
        title="Suggested next actions"
        items={analysis.nextActions}
        emptyText="Pick up the issue and continue; no preparation gaps were found."
      />

      <Inline space="space.100">
        <LoadingButton appearance="primary" onClick={postBrief} isLoading={posting}>
          Post handoff brief as comment
        </LoadingButton>
        <Button onClick={() => setShowBrief((value) => !value)}>
          {showBrief ? 'Hide brief' : 'Preview brief'}
        </Button>
        <Button onClick={load}>Refresh</Button>
      </Inline>

      {showBrief && (
        <Stack space="space.050">
          <Heading size="small">Brief preview</Heading>
          {brief.split('\n').map((line, index) => (
            <Text key={index}>{line || ' '}</Text>
          ))}
        </Stack>
      )}

      <Text>
        Tip: ask Rovo or any MCP-connected agent to “analyze the handoff for{' '}
        {analysis.key}” — Handoff Lens exposes the same checks as MCP tools.
      </Text>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
