import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const archiveName = 'supramark-npm';

export function resolveReleaseArchive({ runId, ref, sha, event }, api) {
  const hasArchive = id => api('actions/runs/' + id + '/artifacts').some(page =>
    page.artifacts.some(artifact => artifact.name === archiveName && !artifact.expired)
  );

  // A full rerun keeps its original run ID and artifacts.
  if (hasArchive(runId)) return runId;
  if (event !== 'push' || !ref.startsWith('refs/tags/npm/v')) return null;

  // A new run of the same tag can also recover an archive. Only accept
  // archives from this workflow, on the same tag and exact commit.
  const query = new URLSearchParams({ event: 'push', head_sha: sha, per_page: '100' });
  const runs = api('actions/workflows/npm-release.yml/runs?' + query)
    .flatMap(page => page.workflow_runs)
    .filter(run =>
      run.id < runId && run.event === 'push' && run.head_sha === sha &&
      run.head_branch === ref.slice('refs/tags/'.length)
    )
    .sort((left, right) => left.id - right.id);
  for (const run of runs) {
    if (hasArchive(run.id)) return run.id;
  }
  return null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_REF, GITHUB_SHA, GITHUB_EVENT_NAME, GITHUB_OUTPUT } =
    process.env;
  if (![GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_REF, GITHUB_SHA, GITHUB_EVENT_NAME, GITHUB_OUTPUT].every(Boolean))
    throw new Error('GitHub Actions release context is required.');
  const api = endpoint => JSON.parse(execFileSync('gh', [
    'api', '--paginate', '--slurp', 'repos/' + GITHUB_REPOSITORY + '/' + endpoint,
  ], { encoding: 'utf8' }));
  const run = resolveReleaseArchive({
    runId: Number(GITHUB_RUN_ID), ref: GITHUB_REF, sha: GITHUB_SHA, event: GITHUB_EVENT_NAME,
  }, api);
  if (run !== null) console.log('Reusing npm tarballs from workflow run ' + run);
  appendFileSync(GITHUB_OUTPUT, 'run_id=' + (run ?? '') + '\n');
}
