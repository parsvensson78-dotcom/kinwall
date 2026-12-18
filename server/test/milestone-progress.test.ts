// Milestone progress is summed in JS from one read of the earned sources: the old correlated SQL
// re-read every completion for every enrollment (about 31 000 D1 rows per call for 28 goals).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { progressOf, type SourceRow } from '../src/milestones.ts';

const sources: SourceRow[] = [
  { member_id: 'leo', source: 'chore:a:2026-12-01', points: 5, chores: 1 },
  { member_id: 'leo', source: 'chore:b:2026-12-02', points: 3, chores: 1 },
  { member_id: 'leo', source: 'checkin:2026-12-02', points: 2, chores: 0 },
  { member_id: 'maya', source: 'chore:a:2026-12-01', points: 7, chores: 1 },
];

test('milestone progress: counts only the member sources missing from the baseline', () => {
  const bySource = new Map<string, SourceRow[]>();
  for (const s of sources) bySource.set(s.member_id, [...(bySource.get(s.member_id) ?? []), s]);
  assert.equal(progressOf('points', '["chore:a:2026-12-01"]', bySource.get('leo') ?? []), 5);
  assert.equal(progressOf('chores', '["chore:a:2026-12-01"]', bySource.get('leo') ?? []), 1);
  assert.equal(progressOf('points', '[]', bySource.get('maya') ?? []), 7);
  assert.equal(progressOf('points', 'not json', bySource.get('leo') ?? []), 10);
  assert.equal(progressOf('chores', '[]', []), 0);
});
