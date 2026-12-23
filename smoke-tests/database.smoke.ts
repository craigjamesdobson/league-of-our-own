import { test, expect } from '@playwright/test';
import { z } from 'zod';
import { databaseRequest, readSmokeSettings } from './helpers';

test('database API exposes valid operational settings', async ({ request }) => {
  const settings = await readSmokeSettings(request);
  expect(settings.activeSeason).toMatch(/^\d{2}-\d{2}$/);
  expect(settings.currentGameweek).toBeGreaterThanOrEqual(1);
  expect(settings.currentGameweek).toBeLessThanOrEqual(38);
});

test('public player and club views are reachable', async ({ request }) => {
  const resources: { table: string; field: string }[] = [
    { table: 'players_view', field: 'player_id' },
    { table: 'teams', field: 'id' },
  ];
  for (const { table, field } of resources) {
    const response = await request.get(databaseRequest.url(`${table}?select=${field}&limit=1`), {
      headers: databaseRequest.headers(),
    });
    expect(response.ok(), `${table} returned HTTP ${response.status()}`).toBe(true);
    const body: unknown = await response.json();
    z.array(z.object({ [field]: z.number().int() })).parse(body);
  }
});

test('player season totals match the recorded fixture statistics', async ({ request }) => {
  const totalsResponse = await request.get(
    databaseRequest.url('player_season_statistics?select=player_id,goals,points&order=points.desc&limit=1'),
    { headers: databaseRequest.headers() },
  );
  expect(totalsResponse.ok(), `Season totals returned HTTP ${totalsResponse.status()}`).toBe(true);
  const [leader] = z.array(z.object({
    player_id: z.number().int(),
    goals: z.number().int(),
    points: z.number().int(),
  })).parse(await totalsResponse.json());
  if (!leader) return;

  const rowsResponse = await request.get(
    databaseRequest.url(`player_statistics?select=goals,points&player_id=eq.${leader.player_id}`),
    { headers: databaseRequest.headers() },
  );
  expect(rowsResponse.ok(), `Player statistics returned HTTP ${rowsResponse.status()}`).toBe(true);
  const rows = z.array(z.object({ goals: z.number().int().nullable(), points: z.number().int() }))
    .parse(await rowsResponse.json());

  expect(leader.points).toBe(rows.reduce((total, row) => total + row.points, 0));
  expect(leader.goals).toBe(rows.reduce((total, row) => total + (row.goals ?? 0), 0));
});

test('top players by position RPC is installed and responds', async ({ request }) => {
  const response = await request.get(databaseRequest.url('rpc/get_top_players_by_position'), {
    headers: databaseRequest.headers(),
  });
  expect(response.ok(), `Top players RPC returned HTTP ${response.status()}`).toBe(true);
  const players = z.array(z.object({
    position: z.number().int().min(1).max(4),
    player_id: z.number().int(),
    points: z.number().int(),
  })).parse(await response.json());
  expect(new Set(players.map(player => player.position)).size).toBeLessThanOrEqual(4);
});

test('public team lookup RPC is installed and responds', async ({ request }) => {
  const settings = await readSmokeSettings(request);
  const response = await request.get(databaseRequest.url('rpc/get_drafted_teams_by_season'), {
    headers: databaseRequest.headers(),
    params: { active_season_param: settings.activeSeason },
  });
  expect(response.ok(), `Team lookup RPC returned HTTP ${response.status()}`).toBe(true);
  const body: unknown = await response.json();
  const teams = z.array(z.object({ drafted_team_id: z.number().int() })).nullable().parse(body);
  if (!settings.leagueDataPublic) expect(teams ?? []).toHaveLength(0);
});

test('anonymous users cannot read contact details, edit keys or pending requests', async ({ request }) => {
  for (const query of [
    'drafted_teams?select=key,team_email&limit=0',
    'transfer_requests?select=transfer_request_id&limit=0',
  ]) {
    const response = await request.get(databaseRequest.url(query), { headers: databaseRequest.headers() });
    expect([401, 403]).toContain(response.status());
    const body: unknown = await response.json();
    expect(z.object({ code: z.string() }).parse(body).code).toBe('42501');
  }
});
