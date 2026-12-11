// The demo's Spotify (VITE_MOCK=1): pretends to connect, nothing sent anywhere.
// Answers the same paths as server/src/routes/spotify.ts.
import type { SpotifyStatus } from './api.ts'

let connected = false

export async function mockSpotifyRequest(path: string, opts: RequestInit): Promise<unknown> {
  const method = opts.method ?? 'GET'
  if (path === 'api/spotify' && method === 'GET') {
    return { state: connected ? 'ready' : 'off', speakers: connected ? ['Kitchen', 'Living room'] : [], redirectUri: 'https://kinwall.example/api/spotify/callback' } satisfies SpotifyStatus
  }
  if (path === 'api/spotify' && method === 'DELETE') { connected = false; return { ok: true } }
  if (path === 'api/spotify/connect') { connected = true; return { url: '#/settings?tab=calendars&spotify=connected' } }
  return { ok: true }
}
