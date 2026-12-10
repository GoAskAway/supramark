import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveReleaseArchive } from './npm-release-recovery.mjs';

const release = { runId: 30, ref: 'refs/tags/npm/v0.1.0', sha: 'release-commit', event: 'push' };
const archive = [{ name: 'supramark-npm', expired: false }];

function simulate(runs, artifacts) {
  return endpoint => {
    if (endpoint.startsWith('actions/workflows/npm-release.yml/runs?')) return [{ workflow_runs: runs }];
    const id = Number(endpoint.match(/^actions\/runs\/(\d+)\/artifacts$/)?.[1]);
    assert.ok(id, 'Unexpected API endpoint: ' + endpoint);
    return [{ artifacts: artifacts[id] ?? [] }];
  };
}

test('a full rerun reuses the archive already uploaded for this run', () => {
  assert.equal(resolveReleaseArchive(release, simulate([], { 30: archive })), 30);
});

test('a new run for the same tag and commit can recover the first archive', () => {
  const run = { head_branch: 'npm/v0.1.0', head_sha: release.sha, event: 'push' };
  const previous = [
    { ...run, id: 20 },
    { ...run, id: 10 },
    { ...run, id: 5, head_sha: 'wrong-commit' },
    { ...run, id: 6, head_branch: 'npm/v0.0.9' },
    { ...run, id: 7, event: 'pull_request' },
    { ...run, id: 9 },
  ];
  assert.equal(resolveReleaseArchive(release, simulate(previous, {
    20: archive, 10: archive, 5: archive, 6: archive, 7: archive,
    9: [{ name: 'supramark-npm', expired: true }],
  })), 10);
});

test('an absent archive still allows a run that never reached pack to build', () => {
  assert.equal(resolveReleaseArchive(release, simulate([], {
    30: [{ name: 'supramark-windows-native', expired: false }],
  })), null);
});

test('pull requests reuse only their own run archive', () => {
  const pull = { ...release, ref: 'refs/pull/313/merge', event: 'pull_request' };
  assert.equal(resolveReleaseArchive(pull, endpoint => {
    assert.equal(endpoint, 'actions/runs/30/artifacts');
    return [{ artifacts: [] }];
  }), null);
});
