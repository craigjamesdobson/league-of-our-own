import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '../app/types/database.types';
import { calculateWeeklyStats } from '../app/composables/useWeeklyStats';
import { prepareFplFixturesForSync } from '../server/utils/fplFixtures';
import { prepareFplPlayersForSync } from '../server/utils/fplPlayers';
import { prepareFplTeamsForSync } from '../server/utils/fplTeams';
import { assertLocalSupabaseUrl } from '../server/utils/localSupabase';
import {
  simulateSeason,
  type SeasonSimulation,
  type WeeklyTotals,
} from '../server/utils/seasonSimulation';
import { buildSeasonDataSql, buildWeeklyStatisticsSql } from '../server/utils/seasonSimulationSql';

const FPL_BOOTSTRAP_URL = 'https://fantasy.premierleague.com/api/bootstrap-static/';
const FPL_FIXTURES_URL = 'https://fantasy.premierleague.com/api/fixtures/';
const STAGING_CONFIRMATION = 'simulate-staging';
const OUTPUT_ROOT = '.scratch/season-simulation';

const USAGE = `Simulate a League of Our Own season with generated teams and scores.

Usage:
  pnpm db:simulate-season --target local [options]
  pnpm db:simulate-season --target dry-run [options]
  STAGING_DB_PASSWORD=... pnpm db:simulate-season --target staging \\
    --staging-project-id <ID> --staging-pooler-host <HOST> \\
    --staging-anon-key <KEY> --prod-project-id <ID> [options]

Options:
  --through <week>   Last gameweek with results, 3-38 (default 25)
  --teams <count>    Number of simulated fantasy teams, 2-200 (default 45)
  --seed <number>    Starting seed; the same seed gives the same season (default 1)
  --season <season>  Active season label (default 26-27)

Every run replaces the target's clubs, players, fixtures, fantasy teams,
transfers, transfer requests and scores. Production is refused.`;

const argumentsSchema = z.object({
  'target': z.enum(['local', 'staging', 'dry-run']),
  'through': z.coerce.number().int().min(3).max(38).default(25),
  'teams': z.coerce.number().int().min(2).max(200).default(45),
  'seed': z.coerce.number().int().min(0).default(1),
  'season': z.string().regex(/^\d{2}-\d{2}$/).default('26-27'),
  'staging-project-id': z.string().regex(/^[a-z0-9]{20}$/).optional(),
  'staging-pooler-host': z.string().regex(/^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/).optional(),
  'staging-anon-key': z.string().min(20).optional(),
  'prod-project-id': z.string().regex(/^[a-z0-9]{20}$/).optional(),
});

type Arguments = z.infer<typeof argumentsSchema>;

type Target = {
  label: string;
  databaseUrl: string;
  databasePassword: string | undefined;
  apiUrl: string;
  anonKey: string;
  emailDomain: string;
};

const fplBootstrapSchema = z.object({
  teams: z.array(z.unknown()),
  elements: z.array(z.unknown()),
});

const profileRowsSchema = z.array(z.object({ id: z.string().uuid() }));
const countsSchema = z.object({ teams: z.number(), real_emails: z.number(), statistics: z.number() });

const readArguments = (): Arguments => {
  const { values } = parseArgs({
    options: {
      'target': { type: 'string' },
      'through': { type: 'string' },
      'teams': { type: 'string' },
      'seed': { type: 'string' },
      'season': { type: 'string' },
      'staging-project-id': { type: 'string' },
      'staging-pooler-host': { type: 'string' },
      'staging-anon-key': { type: 'string' },
      'prod-project-id': { type: 'string' },
      'help': { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(USAGE);
    process.exit(0);
  }
  const parsed = argumentsSchema.safeParse(values);
  if (!parsed.success) {
    console.error(USAGE);
    throw new Error(parsed.error.issues.map(issue => `--${issue.path.join('.')}: ${issue.message}`).join('\n'));
  }
  return parsed.data;
};

const fetchJson = async (url: string): Promise<unknown> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} responded with status ${response.status}`);
  return await response.json();
};

const readLocalTarget = (): Target => {
  const output = execFileSync('supabase', ['status', '-o', 'env'], { encoding: 'utf8' });
  const environment = new Map([...output.matchAll(/^([A-Z_]+)="(.*)"$/gm)].map(match => [match[1]!, match[2]!]));
  const databaseUrl = environment.get('DB_URL');
  const apiUrl = environment.get('API_URL');
  const anonKey = environment.get('ANON_KEY');
  if (!databaseUrl || !apiUrl || !anonKey) throw new Error('Start local Supabase before simulating a season.');
  assertLocalSupabaseUrl(databaseUrl);
  assertLocalSupabaseUrl(apiUrl);
  return { label: 'local Supabase', databaseUrl, databasePassword: undefined, apiUrl, anonKey, emailDomain: 'local.test' };
};

const readStagingTarget = (args: Arguments): Target => {
  const projectId = args['staging-project-id'];
  const poolerHost = args['staging-pooler-host'];
  const anonKey = args['staging-anon-key'];
  const productionId = args['prod-project-id'];
  const password = process.env.STAGING_DB_PASSWORD;
  if (!projectId || !poolerHost || !anonKey || !productionId) {
    throw new Error('Staging needs --staging-project-id, --staging-pooler-host, --staging-anon-key and --prod-project-id.');
  }
  if (projectId === productionId) {
    throw new Error('SAFETY CHECK FAILED: the staging project ID matches production. Nothing was changed.');
  }
  if (!password) throw new Error('Set STAGING_DB_PASSWORD for the staging database.');
  return {
    label: `staging project ${projectId}`,
    databaseUrl: `postgresql://postgres.${projectId}@${poolerHost}:5432/postgres?sslmode=require`,
    databasePassword: password,
    apiUrl: `https://${projectId}.supabase.co`,
    anonKey,
    emailDomain: 'staging.test',
  };
};

const runSql = (target: Target, sql: string): string => execFileSync(
  'psql',
  [target.databaseUrl, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-1', '-f', '-'],
  {
    input: sql,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: target.databasePassword ? { ...process.env, PGPASSWORD: target.databasePassword } : process.env,
  },
).trim();

const readJson = <T>(target: Target, schema: z.ZodType<T>, sql: string): T => schema.parse(JSON.parse(runSql(target, sql)));

const confirm = async (prompt: string, expected: string): Promise<boolean> => {
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await readline.question(prompt);
  readline.close();
  return answer.trim() === expected;
};

const weeklyFromApp = async (target: Target, season: string, throughGameweek: number): Promise<WeeklyTotals[]> => {
  const supabase = createClient<Database>(target.apiUrl, target.anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const weeks = Array.from({ length: throughGameweek }, (_, index) => index + 1);
  const results = await Promise.all(weeks.map(async (week) => {
    const { data, error } = await supabase.rpc('get_drafted_teams_with_player_points_by_gameweek', {
      game_week_param: week,
      active_season_param: season,
    });
    if (error) throw new Error(`Gameweek ${week} team points could not be read: ${error.message}`);
    return (data ?? []).map((team): WeeklyTotals => {
      const stats = calculateWeeklyStats(team, week);
      return {
        team: team.drafted_team_id,
        week,
        points: stats.points,
        goals: stats.goals ?? 0,
        assists: stats.assists ?? 0,
        clean_sheets: stats.clean_sheets ?? 0,
        red_cards: stats.red_cards ?? 0,
      };
    });
  }));
  return results.flat();
};

const compareWeekly = (expected: readonly WeeklyTotals[], actual: readonly WeeklyTotals[]) => {
  const key = (row: WeeklyTotals) => `${row.team}:${row.week}`;
  const actualByKey = new Map(actual.map(row => [key(row), row]));
  const differences = expected.flatMap((row) => {
    const match = actualByKey.get(key(row));
    if (!match) return [{ row, field: 'missing', expected: 0, actual: 0 }];
    return (['points', 'goals', 'assists', 'clean_sheets', 'red_cards'] as const)
      .filter(field => match[field] !== row[field])
      .map(field => ({ row, field, expected: row[field], actual: match[field] }));
  });
  return {
    scoring: differences.filter(difference => ['missing', 'points', 'goals', 'assists'].includes(difference.field)),
    counts: differences.filter(difference => ['clean_sheets', 'red_cards'].includes(difference.field)),
    extraRows: actual.length - expected.length,
  };
};

const verifyLeagueTable = async (target: Target, season: string, simulation: SeasonSimulation, throughGameweek: number) => {
  const supabase = createClient<Database>(target.apiUrl, target.anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await supabase.rpc('get_weekly_stats_for_gameweek', {
    target_week: throughGameweek,
    active_season_param: season,
  });
  if (error) throw new Error(`League table could not be read: ${error.message}`);
  const expectedTotals = simulation.expectedWeekly.reduce(
    (totals, row) => totals.set(row.team, (totals.get(row.team) ?? 0) + row.points),
    new Map<number, number>(),
  );
  return (data ?? []).filter(row => expectedTotals.get(row.drafted_team_id) !== row.total_points)
    .map(row => `${row.team_name}: table ${row.total_points}, expected ${expectedTotals.get(row.drafted_team_id)}`);
};

const seasonTotalsSchema = z.array(z.object({ player_id: z.number(), goals: z.number(), points: z.number() }));

const verifySeasonTotals = (target: Target, simulation: SeasonSimulation): string => {
  const exists = runSql(target, `select to_regclass('public.player_season_statistics') is not null;`) === 't';
  if (!exists) return 'skipped (the view is not on this database yet)';
  const rows = readJson(target, seasonTotalsSchema, `select coalesce(json_agg(s), '[]') from (select player_id, goals, points from public.player_season_statistics) s;`);
  const expected = simulation.playerStatistics.reduce(
    (totals, row) => totals.set(row.player_id, {
      goals: (totals.get(row.player_id)?.goals ?? 0) + row.goals,
      points: (totals.get(row.player_id)?.points ?? 0) + row.points,
    }),
    new Map<number, { goals: number; points: number }>(),
  );
  const wrong = rows.filter(row => expected.get(row.player_id)?.goals !== row.goals || expected.get(row.player_id)?.points !== row.points);
  return wrong.length || rows.length !== expected.size
    ? `FAILED: ${wrong.length} players differ, ${rows.length} rows for ${expected.size} players`
    : `matches for all ${expected.size} players`;
};

const describeSimulation = (simulation: SeasonSimulation, throughGameweek: number) => {
  const { scenarios } = simulation;
  const lines = [
    `Seed ${simulation.seed}: ${simulation.draftedTeams.length} teams, ${simulation.draftedTransfers.length} transfers, gameweeks 1-${throughGameweek}.`,
    `${simulation.playerStatistics.length} player statistic rows (the API returns at most 1,000 per request).`,
    `${simulation.expectedWeekly.length} weekly team totals.`,
    `Hat-trick: player ${scenarios.hatTrick.player_id}, fixture ${scenarios.hatTrick.fixture_id} (${scenarios.hatTrick.points} points).`,
    `Brace: player ${scenarios.brace.player_id}, fixture ${scenarios.brace.fixture_id} (${scenarios.brace.points} points).`,
    `Clean sheet and red card: player ${scenarios.cleanSheetWithRedCard.player_id} (${scenarios.cleanSheetWithRedCard.points} points).`,
    `Red card only: player ${scenarios.redCardOnly.player_id} (${scenarios.redCardOnly.points} points).`,
    `Goalkeeper goal: player ${scenarios.goalkeeperGoal.player_id} (${scenarios.goalkeeperGoal.points} points).`,
    scenarios.doubleGameweek
      ? `Double gameweek ${scenarios.doubleGameweek.doubleWeek} for clubs ${scenarios.doubleGameweek.clubs.join(' and ')} (blank in gameweek ${scenarios.doubleGameweek.blankWeek}); player ${scenarios.doubleGameweek.scorer} scores in both matches.`
      : 'No double gameweek: simulate through gameweek 5 or later for one.',
    scenarios.weeklyWinnerTie
      ? `Weekly winner tie in gameweek ${scenarios.weeklyWinnerTie.week}: teams ${scenarios.weeklyWinnerTie.teams.join(', ')} on ${scenarios.weeklyWinnerTie.points}.`
      : 'No weekly winner tie found within 100 seeds.',
  ];
  return lines.join('\n');
};

const simulate = async () => {
  const args = readArguments();
  const target = args.target === 'local'
    ? readLocalTarget()
    : args.target === 'staging'
      ? readStagingTarget(args)
      : null;

  console.log('Fetching official FPL clubs, players and fixtures...');
  const [bootstrapPayload, fixturesPayload] = await Promise.all([fetchJson(FPL_BOOTSTRAP_URL), fetchJson(FPL_FIXTURES_URL)]);
  const bootstrap = fplBootstrapSchema.parse(bootstrapPayload);
  const clubs = prepareFplTeamsForSync({ teams: bootstrap.teams });
  const players = prepareFplPlayersForSync({ elements: bootstrap.elements });
  const fixtures = prepareFplFixturesForSync(fixturesPayload, clubs.map(club => club.id));

  const simulation = simulateSeason({
    options: {
      seed: args.seed,
      throughGameweek: args.through,
      teamCount: args.teams,
      season: args.season,
      emailDomain: target?.emailDomain ?? 'local.test',
    },
    players: players.map(player => ({
      player_id: player.player_id,
      position: player.element_type,
      club: player.team,
      cost: (player.now_cost + player.cost_change_start_fall) / 10,
      minutes: player.minutes,
      available: player.status !== 'u',
    })),
    fixtures,
  });
  console.log(describeSimulation(simulation, args.through));

  const outputDirectory = `${OUTPUT_ROOT}/${new Date().toISOString().replaceAll(':', '-')}`;
  mkdirSync(outputDirectory, { recursive: true, mode: 0o700 });
  writeFileSync(`${outputDirectory}/simulation.json`, JSON.stringify(simulation, null, 2) + '\n', { mode: 0o600 });

  if (!target) {
    const placeholder = '00000000-0000-4000-8000-000000000000';
    writeFileSync(`${outputDirectory}/season-data.sql`, buildSeasonDataSql({
      simulation, clubs, players, season: args.season, authorId: placeholder, verifierId: placeholder,
    }), { mode: 0o600 });
    writeFileSync(`${outputDirectory}/weekly-statistics.sql`, buildWeeklyStatisticsSql(simulation.expectedWeekly), { mode: 0o600 });
    console.log(`Dry run: nothing was written to a database. Files are in ${outputDirectory}.`);
    return;
  }

  const profiles = readJson(target, profileRowsSchema, `select coalesce(json_agg(p), '[]') from (select id from public.profiles order by id limit 2) p;`);
  const author = profiles[0]?.id;
  const verifier = profiles[1]?.id ?? author;
  if (!author || !verifier) {
    throw new Error('The target needs at least one admin profile to record who entered and verified results. Sign in to it once first.');
  }
  const counts = readJson(target, countsSchema, `select json_build_object(
    'teams', (select count(*) from public.drafted_teams),
    'real_emails', (select count(*) from public.drafted_teams where team_email !~ '\\.test$'),
    'statistics', (select count(*) from public.player_statistics));`);

  console.log(`\nTarget: ${target.label}`);
  console.log(`This replaces ${counts.teams} fantasy teams (${counts.real_emails} with non-test email addresses) and ${counts.statistics} player statistic rows.`);
  if (args.target === 'staging' && !(await confirm(`Type '${STAGING_CONFIRMATION}' to continue: `, STAGING_CONFIRMATION))) {
    console.log('Cancelled. Nothing was changed.');
    return;
  }

  runSql(target, buildSeasonDataSql({ simulation, clubs, players, season: args.season, authorId: author, verifierId: verifier }));
  console.log('Wrote clubs, players, fixtures, fantasy teams, transfers and player statistics.');

  const fromApp = await weeklyFromApp(target, args.season, args.through);
  const comparison = compareWeekly(simulation.expectedWeekly, fromApp);
  if (comparison.scoring.length || comparison.extraRows) {
    comparison.scoring.slice(0, 20).forEach(difference =>
      console.error(`Team ${difference.row.team}, gameweek ${difference.row.week}: ${difference.field} expected ${difference.expected}, app gave ${difference.actual}`));
    throw new Error(`The app's team points disagree with the simulation (${comparison.scoring.length} differences, ${comparison.extraRows} extra rows). Weekly totals were not written.`);
  }
  runSql(target, buildWeeklyStatisticsSql(fromApp));
  console.log(`Team points from the app's own calculation match the simulation for all ${fromApp.length} team-weeks, and were saved.`);
  if (comparison.counts.length) {
    console.log(`Note: ${comparison.counts.length} team-weeks count clean sheets or red cards once per player per gameweek, where the simulation counts each match (only in double gameweeks).`);
  }

  const tableProblems = await verifyLeagueTable(target, args.season, simulation, args.through);
  console.log(tableProblems.length
    ? `League table FAILED:\n${tableProblems.join('\n')}`
    : `League table totals after gameweek ${args.through} match for every team.`);
  const seasonTotals = verifySeasonTotals(target, simulation);
  console.log(`Player season totals view: ${seasonTotals}.`);
  console.log(`Simulation details saved to ${outputDirectory}/simulation.json.`);
  if (tableProblems.length || seasonTotals.startsWith('FAILED')) process.exitCode = 1;
};

await simulate();
