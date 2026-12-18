// Milestone progress uses the same earned sources as profiles, never spendable balances.
import type { Context } from 'hono';
import type { KinwallDb } from './db.ts';
import type { Env } from './env.ts';
import { emit } from './bus.ts';
import { notifyChoreApproval } from './notify.ts';

// Stable chore/day keys survive undo/re-tick (which can replace a completion's row id).
export const MILESTONE_SOURCES = `SELECT member_id, 'chore:' || chore_id || ':' || date AS source, COALESCE(points_awarded, 0) AS points, 1 AS chores FROM chore_completions WHERE status = 'approved'
 UNION ALL SELECT member_id, 'checkin:' || date, points, 0 FROM check_ins
 UNION ALL SELECT member_id, 'bonus:' || id, amount, 0 FROM point_entries WHERE reason = 'bonus'`;

export const MILESTONE_PROGRESS = `(SELECT COALESCE(SUM(CASE m.metric WHEN 'points' THEN s.points ELSE s.chores END), 0)
 FROM (${MILESTONE_SOURCES}) s WHERE s.member_id = e.member_id AND s.source NOT IN (SELECT value FROM json_each(e.baseline)))`;

export type MilestoneMember = { memberId: string; startedAt: string; progress: number; earnedAt: string | null; givenAt: string | null };
export type Milestone = { id: string; title: string; emoji: string | null; reward: string; metric: 'points' | 'chores'; target: number; active: boolean; createdAt: string; members: MilestoneMember[] };
export type MilestoneRow = { id: string; title: string; emoji: string | null; reward: string; metric: 'points' | 'chores'; target: number; active: number; created_at: string };
export type EnrollmentRow = { milestone_id: string; member_id: string; started_at: string; baseline: string; paused_sources: string | null; paused_progress: number | null; earned_at: string | null; given_at: string | null };

export type SourceRow = { member_id: string; source: string; points: number; chores: number };

/** What an enrollment has earned since it began: the member's sources missing from its baseline.
 * Same sum as MILESTONE_PROGRESS, done here from one read of the sources, because the SQL form
 * re-reads every completion for every enrollment (D1 counted about 31 000 rows per call). */
export function progressOf(metric: 'points' | 'chores', baseline: string, memberSources: SourceRow[]): number {
  let before: Set<string>;
  try { before = new Set((JSON.parse(baseline) as unknown[]).map(String)); } catch { before = new Set(); }
  let sum = 0;
  for (const s of memberSources) if (!before.has(s.source)) sum += metric === 'points' ? Number(s.points) || 0 : Number(s.chores) || 0;
  return sum;
}

function bySource(rows: SourceRow[]): Map<string, SourceRow[]> {
  const out = new Map<string, SourceRow[]>();
  for (const r of rows) { const list = out.get(r.member_id); if (list) list.push(r); else out.set(r.member_id, [r]); }
  return out;
}

export async function listMilestones(db: KinwallDb, memberId?: string, archived = false): Promise<Milestone[]> {
  const only = memberId ? [memberId] : [];
  const [definitions, enrollments, sources] = await db.batch<unknown>([
    db.prepare(`SELECT * FROM reward_milestones ${archived ? '' : 'WHERE active = 1'} ORDER BY created_at, id`),
    db.prepare(`SELECT e.*, m.metric FROM reward_milestone_members e JOIN reward_milestones m ON m.id = e.milestone_id ${memberId ? 'WHERE e.member_id = ?' : ''}`).bind(...only),
    db.prepare(`SELECT member_id, source, points, chores FROM (${MILESTONE_SOURCES}) ${memberId ? 'WHERE member_id = ?' : ''}`).bind(...only),
  ]);
  const earned = bySource(sources.results as SourceRow[]);
  const withProgress = (enrollments.results as (EnrollmentRow & { metric: 'points' | 'chores' })[]).map(e => ({ ...e, progress: progressOf(e.metric, e.baseline, earned.get(e.member_id) ?? []) }));
  return (definitions.results as MilestoneRow[]).map(m => ({
    id: m.id, title: m.title, emoji: m.emoji, reward: m.reward, metric: m.metric, target: m.target, active: !!m.active, createdAt: m.created_at,
    members: withProgress.filter(e => e.milestone_id === m.id).map(e => ({ memberId: e.member_id, startedAt: e.started_at, progress: e.earned_at ? m.target : Math.max(0, Math.min(m.target, !m.active && e.paused_progress !== null ? e.paused_progress : e.progress)), earnedAt: e.earned_at, givenAt: e.given_at })),
  })).filter(m => m.members.length > 0);
}

/** Conditional UPDATE is the award record and the deduplication gate, even for concurrent writers.
 * Reconcile only after successful writes, never from a GET. Corrections don't revoke earned awards. */
export async function reconcileMilestones(c: Context<{ Bindings: Env }>): Promise<void> {
  const db = c.env.DB;
  // Find who has reached a goal from one cheap read; only those run the guarded UPDATE below, which
  // stays the award record and deduplication gate (it recomputes progress for that one enrollment).
  const [open, sources] = await db.batch<unknown>([
    db.prepare('SELECT e.milestone_id, e.member_id, e.baseline, m.metric, m.target FROM reward_milestone_members e JOIN reward_milestones m ON m.id = e.milestone_id WHERE e.earned_at IS NULL AND m.active = 1'),
    db.prepare(`SELECT member_id, source, points, chores FROM (${MILESTONE_SOURCES})`),
  ]);
  const earned = bySource(sources.results as SourceRow[]);
  const reached = (open.results as { milestone_id: string; member_id: string; baseline: string; metric: 'points' | 'chores'; target: number }[])
    .filter(e => progressOf(e.metric, e.baseline, earned.get(e.member_id) ?? []) >= e.target);
  if (!reached.length) return;
  const now = new Date().toISOString();
  const results = await db.batch<{ milestone_id: string; member_id: string }>(reached.map(r => db.prepare(`UPDATE reward_milestone_members AS e SET earned_at = ?
    WHERE milestone_id = ? AND member_id = ? AND earned_at IS NULL
      AND COALESCE((SELECT value FROM settings WHERE key = 'rewardsEnabled'), 'true') = 'true'
      AND COALESCE((SELECT json_extract(CASE WHEN json_valid(value) THEN value ELSE '{}' END, '$.chores') FROM settings WHERE key = 'features'), 1) <> 0
      AND EXISTS (SELECT 1 FROM reward_milestones m WHERE m.id = e.milestone_id AND m.active = 1 AND ${MILESTONE_PROGRESS} >= m.target)
    RETURNING milestone_id, member_id`).bind(now, r.milestone_id, r.member_id)));
  for (const e of results.flatMap(r => r.results)) {
    const m = await c.env.DB.prepare('SELECT title, emoji, reward FROM reward_milestones WHERE id = ?').bind(e.milestone_id).first<{ title: string; emoji: string | null; reward: string }>();
    if (!m) continue;
    emit(c, 'reward.milestone.earned', { id: e.milestone_id, memberId: e.member_id, title: m.title, reward: m.reward });
    let ctx;
    try { ctx = c.executionCtx; } catch { /* Node has no execution context. */ }
    notifyChoreApproval(c.env, ctx, { owner: e.member_id }, `milestone:${e.milestone_id}:${e.member_id}`, {
      text: () => ({ title: `${m.emoji ?? '🎁'} ${m.title}`, body: m.reward }),
      url: `/#/rewards/${e.member_id}`, memberIds: [e.member_id],
    });
  }
}
