import { describe, expect, it } from 'vitest';
import { calculatePlayerPoints } from '~/logic/fixtures';
import { createMockPlayer } from '~/tests/factories/players';
import {
  createRandom,
  scoreFixture,
  simulateSeason,
  type SimulationFixture,
  type SimulationOptions,
  type SimulationPlayer,
} from '../../../server/utils/seasonSimulation';
import { buildSeasonDataSql, buildWeeklyStatisticsSql } from '../../../server/utils/seasonSimulationSql';

const CLUBS = 20;
const SQUAD_SHAPE: [position: number, count: number][] = [[1, 2], [2, 6], [3, 6], [4, 3]];

const createPlayers = (): SimulationPlayer[] => Array.from({ length: CLUBS }, (_, clubIndex) => clubIndex + 1)
  .flatMap(club => SQUAD_SHAPE.flatMap(([position, count]) => Array.from({ length: count }, (_, index) => ({
    player_id: club * 100 + position * 10 + index,
    position,
    club,
    cost: 4 + ((club + index) % 5),
    minutes: 1500 - index * 200,
    available: true,
  }))));

const createFixtures = (): SimulationFixture[] => {
  const clubs = Array.from({ length: CLUBS }, (_, index) => index + 1);
  const firstHalf = Array.from({ length: CLUBS - 1 }, (_, round) => {
    const rotated = [clubs[0]!, ...clubs.slice(1).map((_, index) => clubs[1 + ((index + round) % (CLUBS - 1))]!)];
    return Array.from({ length: CLUBS / 2 }, (_, pair) => ({
      home: round % 2 === 0 ? rotated[pair]! : rotated[CLUBS - 1 - pair]!,
      away: round % 2 === 0 ? rotated[CLUBS - 1 - pair]! : rotated[pair]!,
    }));
  });
  const rounds = [...firstHalf, ...firstHalf.map(round => round.map(({ home, away }) => ({ home: away, away: home })))];
  return rounds.flatMap((round, weekIndex) => round.map((match, pair) => ({
    id: weekIndex * 10 + pair + 1,
    game_week: weekIndex + 1,
    home_team: match.home,
    away_team: match.away,
  })));
};

const options = (overrides: Partial<SimulationOptions> = {}): SimulationOptions => ({
  seed: 7,
  throughGameweek: 25,
  teamCount: 45,
  season: '26-27',
  emailDomain: 'staging.test',
  ...overrides,
});

const players = createPlayers();
const fixtures = createFixtures();
const simulation = simulateSeason({ options: options(), players, fixtures });
const positionOf = new Map(players.map(player => [player.player_id, player.position]));
const clubOf = new Map(players.map(player => [player.player_id, player.club]));
const costOf = new Map(players.map(player => [player.player_id, player.cost]));

describe('scoreFixture', () => {
  it('scores every combination exactly as the app does when a fixture is entered', () => {
    const combinations = [1, 2, 3, 4].flatMap(position => [0, 1, 2, 3, 4].flatMap(goals => [0, 1, 2].flatMap(assists =>
      [false, true].flatMap(cleanSheet => [false, true].map(redCard => ({ position, goals, assists, cleanSheet, redCard }))))));

    combinations.forEach((combination) => {
      const player = {
        ...createMockPlayer({ position: combination.position }),
        week_goals: combination.goals,
        week_assists: combination.assists,
        week_cleansheet: combination.cleanSheet,
        week_redcard: combination.redCard,
        week_points: 0,
      };
      calculatePlayerPoints(player);
      expect(scoreFixture(combination), JSON.stringify(combination)).toBe(player.week_points);
    });
  });
});

describe('createRandom', () => {
  it('repeats the same sequence for the same seed', () => {
    const first = createRandom(42);
    const second = createRandom(42);
    expect(Array.from({ length: 5 }, first)).toEqual(Array.from({ length: 5 }, second));
  });
});

describe('simulateSeason', () => {
  it('produces identical data for the same inputs', () => {
    expect(simulateSeason({ options: options(), players, fixtures })).toEqual(simulation);
  });

  it('plays every fixture up to the chosen gameweek and leaves the rest unplayed', () => {
    const played = simulation.fixtures.filter(fixture => fixture.game_week <= 25);
    const unplayed = simulation.fixtures.filter(fixture => fixture.game_week > 25);

    expect(played.every(fixture => fixture.home_team_score !== null && fixture.away_team_score !== null)).toBe(true);
    expect(unplayed.every(fixture => fixture.home_team_score === null && fixture.away_team_score === null)).toBe(true);
    expect(simulation.playerStatistics.every(row => (simulation.fixtures.find(fixture => fixture.id === row.fixture_id)?.game_week ?? 99) <= 25)).toBe(true);
  });

  it('keeps every scoreline consistent with the players who scored', () => {
    simulation.fixtures.filter(fixture => fixture.home_team_score !== null).forEach((fixture) => {
      const rows = simulation.playerStatistics.filter(row => row.fixture_id === fixture.id);
      const goalsFor = (club: number) => rows.filter(row => clubOf.get(row.player_id) === club).reduce((total, row) => total + row.goals, 0);
      const assistsFor = (club: number) => rows.filter(row => clubOf.get(row.player_id) === club).reduce((total, row) => total + row.assists, 0);

      expect(goalsFor(fixture.home_team)).toBe(fixture.home_team_score);
      expect(goalsFor(fixture.away_team)).toBe(fixture.away_team_score);
      expect(assistsFor(fixture.home_team)).toBeLessThanOrEqual(fixture.home_team_score ?? 0);
    });
  });

  it('only awards clean sheets to goalkeepers and defenders whose side kept one', () => {
    simulation.playerStatistics.filter(row => row.clean_sheet).forEach((row) => {
      const fixture = simulation.fixtures.find(candidate => candidate.id === row.fixture_id)!;
      const conceded = clubOf.get(row.player_id) === fixture.home_team ? fixture.away_team_score : fixture.home_team_score;
      expect(positionOf.get(row.player_id)).toBeLessThanOrEqual(2);
      expect(conceded).toBe(0);
    });
  });

  it('stores only rows with something to score, with points from the scoring rules', () => {
    simulation.playerStatistics.forEach((row) => {
      expect(row.goals > 0 || row.assists > 0 || row.clean_sheet || row.red_card).toBe(true);
      expect(row.points).toBe(scoreFixture({
        position: positionOf.get(row.player_id)!,
        goals: row.goals,
        assists: row.assists,
        cleanSheet: row.clean_sheet,
        redCard: row.red_card,
      }));
    });
  });

  it('produces more player statistic rows than one API response returns', () => {
    expect(simulation.playerStatistics.length).toBeGreaterThan(1000);
  });

  it('builds valid squads within budget with at most three players per club', () => {
    expect(simulation.draftedTeams).toHaveLength(45);
    simulation.draftedTeams.forEach((team) => {
      const squad = simulation.draftedPlayers.filter(slot => slot.drafted_team === team.drafted_team_id).map(slot => slot.drafted_player);
      const clubCounts = squad.reduce((counts, player) => counts.set(clubOf.get(player)!, (counts.get(clubOf.get(player)!) ?? 0) + 1), new Map<number, number>());
      const cost = squad.reduce((total, player) => total + costOf.get(player)!, 0);

      expect(squad.map(player => positionOf.get(player)).toSorted()).toEqual([1, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4]);
      expect(new Set(squad).size).toBe(11);
      expect(Math.max(...clubCounts.values())).toBeLessThanOrEqual(3);
      expect(cost).toBeLessThanOrEqual(team.allowed_transfers ? 85 : 90);
      expect(team.team_email).toBe(`team-${team.drafted_team_id}@staging.test`);
    });
  });

  it('makes like-for-like transfers only for teams allowed them, within the simulated weeks', () => {
    expect(simulation.draftedTransfers.length).toBeGreaterThan(0);
    simulation.draftedTransfers.forEach((transfer) => {
      const slot = simulation.draftedPlayers.find(candidate => candidate.drafted_player_id === transfer.drafted_player)!;
      const team = simulation.draftedTeams.find(candidate => candidate.drafted_team_id === slot.drafted_team)!;

      expect(team.allowed_transfers).toBe(true);
      expect(positionOf.get(transfer.player_id)).toBe(positionOf.get(slot.drafted_player));
      expect(transfer.transfer_week).toBeGreaterThanOrEqual(2);
      expect(transfer.transfer_week).toBeLessThanOrEqual(25);
    });
  });

  it('includes the awkward scoring cases', () => {
    const { scenarios } = simulation;

    expect(scenarios.hatTrick.goals).toBeGreaterThanOrEqual(3);
    expect(scenarios.brace.goals).toBe(2);
    expect(scenarios.cleanSheetWithRedCard.points).toBe(scoreFixture({
      position: 2, goals: scenarios.cleanSheetWithRedCard.goals, assists: scenarios.cleanSheetWithRedCard.assists, cleanSheet: true, redCard: true,
    }));
    expect(scenarios.redCardOnly.points).toBe(-10);
    expect(positionOf.get(scenarios.goalkeeperGoal.player_id)).toBe(1);
    expect(scenarios.weeklyWinnerTie?.teams.length).toBeGreaterThan(1);
  });

  it('moves one fixture to create a blank and a double gameweek, with a goal in each match of the double', () => {
    const double = simulation.scenarios.doubleGameweek!;
    const moved = simulation.fixtures.find(fixture => fixture.id === double.movedFixtureId)!;
    const club = double.clubs[0]!;
    const clubFixtures = simulation.fixtures.filter(fixture => fixture.game_week === double.doubleWeek && (fixture.home_team === club || fixture.away_team === club));
    const scorerRows = simulation.playerStatistics.filter(row => row.player_id === double.scorer && clubFixtures.some(fixture => fixture.id === row.fixture_id));

    expect(moved.game_week).toBe(double.doubleWeek);
    expect(simulation.fixtures.filter(fixture => fixture.game_week === double.blankWeek)).toHaveLength(9);
    expect(clubFixtures).toHaveLength(2);
    expect(scorerRows).toHaveLength(2);
    expect(scorerRows.every(row => row.goals >= 1)).toBe(true);
  });

  it('works out each team\'s weekly totals from the players active that week', () => {
    expect(simulation.expectedWeekly).toHaveLength(45 * 25);
    const transfer = simulation.draftedTransfers[0]!;
    const slot = simulation.draftedPlayers.find(candidate => candidate.drafted_player_id === transfer.drafted_player)!;
    const weekOf = new Map(simulation.fixtures.map(fixture => [fixture.id, fixture.game_week]));
    const pointsFor = (player: number, week: number) => simulation.playerStatistics
      .filter(row => row.player_id === player && weekOf.get(row.fixture_id) === week)
      .reduce((total, row) => total + row.points, 0);
    const teamWeek = (week: number) => simulation.expectedWeekly.find(row => row.team === slot.drafted_team && row.week === week)!;
    const others = (week: number) => simulation.draftedPlayers
      .filter(candidate => candidate.drafted_team === slot.drafted_team && candidate.drafted_player_id !== slot.drafted_player_id)
      .map((candidate) => {
        const latest = simulation.draftedTransfers
          .filter(item => item.drafted_player === candidate.drafted_player_id && item.transfer_week <= week)
          .toSorted((left, right) => right.transfer_week - left.transfer_week)[0];
        return pointsFor(latest?.player_id ?? candidate.drafted_player, week);
      })
      .reduce((total, points) => total + points, 0);
    const before = transfer.transfer_week - 1;
    const earlierTransfer = simulation.draftedTransfers
      .filter(item => item.drafted_player === slot.drafted_player_id && item.transfer_week <= before)
      .toSorted((left, right) => right.transfer_week - left.transfer_week)[0];

    expect(teamWeek(transfer.transfer_week).points).toBe(others(transfer.transfer_week) + pointsFor(transfer.player_id, transfer.transfer_week));
    expect(teamWeek(before).points).toBe(others(before) + pointsFor(earlierTransfer?.player_id ?? slot.drafted_player, before));
  });

  it.each([
    [{ throughGameweek: 2 }, 'gameweek from 3 to 38'],
    [{ throughGameweek: 39 }, 'gameweek from 3 to 38'],
    [{ teamCount: 1 }, 'Team count'],
    [{ emailDomain: 'example.com' }, '.test domain'],
    [{ season: '2026' }, 'Season'],
  ])('rejects invalid options: %o', (override, message) => {
    expect(() => simulateSeason({ options: options(override), players, fixtures })).toThrow(message);
  });
});

describe('buildSeasonDataSql', () => {
  const sql = buildSeasonDataSql({
    simulation,
    clubs: [{ id: 1, name: 'North', short_name: 'NOR' }],
    players: [{ player_id: 101, web_name: 'Player' }],
    season: '26-27',
    authorId: 'author-id',
    verifierId: 'verifier-id',
  });

  it('clears child tables before the tables they reference', () => {
    const order = ['transfer_request_items', 'transfer_requests', 'drafted_transfers', 'drafted_players', 'weekly_statistics', 'drafted_teams', 'player_statistics', 'fixtures', 'players', 'teams']
      .map(table => sql.indexOf(`delete from public.${table};`));

    expect(order.every(position => position >= 0)).toBe(true);
    expect(order).toEqual(order.toSorted((left, right) => left - right));
  });

  it('records who entered and verified each played fixture, and sets the current gameweek', () => {
    expect(sql).toContain('"populated_by"');
    expect(sql).toContain('"verifier-id"');
    expect(sql).toContain('{"setting_key":"current_gameweek","setting_value":"25"}');
    expect(sql).toContain('{"setting_key":"team_registration_open","setting_value":"false"}');
  });

  it('lets the database assign player statistic ids', () => {
    const statisticsInsert = sql.split('\n\n').find(statement => statement.startsWith('insert into public.player_statistics'))!;
    expect(statisticsInsert.split('\n')[0]).not.toContain('"id"');
  });

  it('refuses data that would break out of the SQL quoting', () => {
    expect(() => buildSeasonDataSql({
      simulation,
      clubs: [{ id: 1, name: '$simulation$', short_name: 'BAD' }],
      players: [],
      season: '26-27',
      authorId: 'author-id',
      verifierId: 'verifier-id',
    })).toThrow('quoting marker');
  });
});

describe('buildWeeklyStatisticsSql', () => {
  it('replaces every weekly total', () => {
    const sql = buildWeeklyStatisticsSql(simulation.expectedWeekly);
    expect(sql.startsWith('delete from public.weekly_statistics;')).toBe(true);
    expect(sql).toContain('insert into public.weekly_statistics ("team", "week", "points", "goals", "assists", "clean_sheets", "red_cards")');
  });
});
