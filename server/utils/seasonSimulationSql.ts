import type { SeasonSimulation, WeeklyTotals } from './seasonSimulation';

type Row = Record<string, string | number | boolean | null>;

const SEASON_START = Date.UTC(2026, 7, 15);
const DAY = 24 * 60 * 60 * 1000;

const CLEARED_TABLES = [
  'transfer_request_items',
  'transfer_requests',
  'drafted_transfers',
  'drafted_players',
  'weekly_statistics',
  'drafted_teams',
  'player_statistics',
  'fixtures',
  'players',
  'teams',
] as const;

const SEQUENCES: [table: string, column: string][] = [
  ['drafted_teams', 'drafted_team_id'],
  ['drafted_players', 'drafted_player_id'],
  ['drafted_transfers', 'drafted_transfer_id'],
  ['fixtures', 'id'],
  ['player_statistics', 'id'],
  ['weekly_statistics', 'id'],
];

const jsonLiteral = (rows: readonly object[]): string => {
  const json = JSON.stringify(rows);
  if (json.includes('$simulation$')) throw new Error('Simulation data contains the SQL quoting marker');
  return `$simulation$${json}$simulation$::jsonb`;
};

const insertRows = (table: string, rows: readonly object[]): string => {
  const columns = Object.keys(rows[0] ?? {});
  if (!rows.length || !columns.length) return '';
  const list = columns.map(column => `"${column}"`).join(', ');
  return `insert into public.${table} (${list})\nselect ${list} from jsonb_populate_recordset(null::public.${table}, ${jsonLiteral(rows)});`;
};

export const gameweekTimestamp = (week: number, hours: number): string =>
  new Date(SEASON_START + (week - 1) * 7 * DAY + hours * 60 * 60 * 1000).toISOString();

export const buildSeasonDataSql = ({ simulation, clubs, players, season, authorId, verifierId }: {
  simulation: SeasonSimulation;
  clubs: readonly object[];
  players: readonly object[];
  season: string;
  authorId: string;
  verifierId: string;
}): string => {
  const throughGameweek = Math.max(...simulation.expectedWeekly.map(row => row.week));
  const fixtures = simulation.fixtures.map((fixture): Row => {
    const played = fixture.home_team_score !== null;
    return {
      ...fixture,
      populated_by: played ? authorId : null,
      populated_at: played ? gameweekTimestamp(fixture.game_week, 72) : null,
      verified_by: played ? verifierId : null,
      verified_at: played ? gameweekTimestamp(fixture.game_week, 96) : null,
    };
  });
  const statistics = simulation.playerStatistics.map((row): Row => ({ ...row, author: authorId }));
  const settings: Row[] = [
    { setting_key: 'active_season', setting_value: season },
    { setting_key: 'current_gameweek', setting_value: String(throughGameweek) },
    { setting_key: 'season_complete', setting_value: 'false' },
    { setting_key: 'site_open', setting_value: 'true' },
    { setting_key: 'league_data_public', setting_value: 'true' },
    { setting_key: 'team_registration_open', setting_value: 'false' },
  ];

  return [
    ...CLEARED_TABLES.map(table => `delete from public.${table};`),
    insertRows('teams', clubs),
    insertRows('players', players),
    insertRows('fixtures', fixtures),
    insertRows('drafted_teams', simulation.draftedTeams),
    insertRows('drafted_players', simulation.draftedPlayers),
    insertRows('drafted_transfers', simulation.draftedTransfers),
    insertRows('player_statistics', statistics),
    `insert into public.settings (setting_key, setting_value)
select setting_key, setting_value from jsonb_populate_recordset(null::public.settings, ${jsonLiteral(settings)})
on conflict (setting_key) do update set setting_value = excluded.setting_value;`,
    ...SEQUENCES.map(([table, column]) =>
      `select setval(pg_get_serial_sequence('public.${table}', '${column}'), coalesce((select max(${column}) from public.${table}), 1), exists(select 1 from public.${table}));`),
  ].filter(Boolean).join('\n\n') + '\n';
};

export const buildWeeklyStatisticsSql = (weekly: readonly WeeklyTotals[]): string => [
  'delete from public.weekly_statistics;',
  insertRows('weekly_statistics', weekly),
  `select setval(pg_get_serial_sequence('public.weekly_statistics', 'id'), coalesce((select max(id) from public.weekly_statistics), 1), exists(select 1 from public.weekly_statistics));`,
].filter(Boolean).join('\n\n') + '\n';
