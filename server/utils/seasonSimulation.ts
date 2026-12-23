export type SimulationPlayer = {
  player_id: number;
  position: number;
  club: number;
  cost: number;
  minutes: number;
  available: boolean;
};

export type SimulationFixture = {
  id: number;
  game_week: number;
  home_team: number;
  away_team: number;
};

export type SimulationOptions = {
  seed: number;
  throughGameweek: number;
  teamCount: number;
  season: string;
  emailDomain: string;
};

export type SimulatedFixture = SimulationFixture & {
  home_team_score: number | null;
  away_team_score: number | null;
};

export type SimulatedPlayerStatistic = {
  player_id: number;
  fixture_id: number;
  goals: number;
  assists: number;
  clean_sheet: boolean;
  red_card: boolean;
  points: number;
};

export type SimulatedDraftedTeam = {
  drafted_team_id: number;
  team_name: string;
  team_owner: string;
  team_email: string;
  allowed_transfers: boolean;
  active_season: string;
  allow_communication: boolean;
  edited_count: number;
  total_team_value: number;
};

export type SimulatedDraftedPlayer = {
  drafted_player_id: number;
  drafted_team: number;
  drafted_player: number;
};

export type SimulatedDraftedTransfer = {
  drafted_transfer_id: number;
  drafted_player: number;
  player_id: number;
  transfer_week: number;
};

export type WeeklyTotals = {
  team: number;
  week: number;
  points: number;
  goals: number;
  assists: number;
  clean_sheets: number;
  red_cards: number;
};

export type SimulationScenarios = {
  hatTrick: SimulatedPlayerStatistic;
  brace: SimulatedPlayerStatistic;
  cleanSheetWithRedCard: SimulatedPlayerStatistic;
  redCardOnly: SimulatedPlayerStatistic;
  goalkeeperGoal: SimulatedPlayerStatistic;
  doubleGameweek: {
    movedFixtureId: number;
    blankWeek: number;
    doubleWeek: number;
    clubs: number[];
    scorer: number;
  } | null;
  weeklyWinnerTie: { week: number; teams: number[]; points: number } | null;
};

export type SeasonSimulation = {
  seed: number;
  fixtures: SimulatedFixture[];
  playerStatistics: SimulatedPlayerStatistic[];
  draftedTeams: SimulatedDraftedTeam[];
  draftedPlayers: SimulatedDraftedPlayer[];
  draftedTransfers: SimulatedDraftedTransfer[];
  expectedWeekly: WeeklyTotals[];
  scenarios: SimulationScenarios;
};

type Random = () => number;

type GoalEvent = { scorer: number; assister: number | null };

type SideOutcome = {
  club: number;
  goals: GoalEvent[];
  redCard: number | null;
};

type ForcedOutcome = {
  home?: Partial<Pick<SideOutcome, 'goals' | 'redCard'>> & { minimumAwayGoals?: number; keepCleanSheet?: boolean };
  away?: Partial<Pick<SideOutcome, 'goals' | 'redCard'>>;
};

const FORMATION = [1, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4];
const LINEUP_SHAPE: Record<number, number> = { 1: 1, 2: 4, 3: 4, 4: 2 };
const SCORER_WEIGHTS: Record<number, number> = { 1: 0, 2: 1, 3: 3, 4: 5 };
const GOAL_DISTRIBUTION = [0.24, 0.33, 0.24, 0.12, 0.05, 0.02];
const MAX_PLAYERS_PER_CLUB = 3;
const TRANSFER_BUDGET = 85;
const STANDARD_BUDGET = 90;
const RED_CARD_CHANCE = 0.06;
const ASSIST_CHANCE = 0.75;
const TIE_SEARCH_ATTEMPTS = 100;
const FIRST_DOUBLE_GAMEWEEK_BLANK = 4;

const GOAL_POINTS: Record<number, number> = { 1: 10, 2: 7, 3: 5, 4: 3 };
const CLEAN_SHEET_POINTS: Record<number, number> = { 1: 5, 2: 2 };

export const scoreFixture = ({ position, goals, assists, cleanSheet, redCard }: {
  position: number;
  goals: number;
  assists: number;
  cleanSheet: boolean;
  redCard: boolean;
}): number => {
  const goalBonus = goals === 2 ? 5 : goals >= 3 ? 10 : 0;
  return goals * (GOAL_POINTS[position] ?? 0)
    + goalBonus
    + assists * 3
    + (cleanSheet ? CLEAN_SHEET_POINTS[position] ?? 0 : 0)
    + (redCard ? -10 : 0);
};

export const createRandom = (seed: number): Random => {
  // MUTATION: a seeded generator has to advance its own state on every call.
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    const mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    const result = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
};

const pickWeighted = <T>(random: Random, items: readonly T[], weight: (item: T) => number): T | undefined => {
  const total = items.reduce((sum, item) => sum + weight(item), 0);
  if (total <= 0) return items[Math.floor(random() * items.length)];
  const target = random() * total;
  const cumulative = items.map((_, index) => items.slice(0, index + 1).reduce((sum, item) => sum + weight(item), 0));
  return items[cumulative.findIndex(value => value > target)] ?? items.at(-1);
};

const shuffle = <T>(random: Random, items: readonly T[]): T[] => items
  .map(item => ({ item, order: random() }))
  .toSorted((left, right) => left.order - right.order)
  .map(({ item }) => item);

const drawGoals = (random: Random): number => {
  const target = random();
  const cumulative = GOAL_DISTRIBUTION.map((_, index) => GOAL_DISTRIBUTION.slice(0, index + 1).reduce((sum, value) => sum + value, 0));
  const goals = cumulative.findIndex(value => value > target);
  return goals === -1 ? GOAL_DISTRIBUTION.length - 1 : goals;
};

const buildLineups = (players: readonly SimulationPlayer[]): Map<number, SimulationPlayer[]> => {
  const clubs = [...new Set(players.map(player => player.club))].toSorted((left, right) => left - right);
  return new Map(clubs.map(club => [club, [1, 2, 3, 4].flatMap(position => players
    .filter(player => player.club === club && player.position === position && player.available)
    .toSorted((left, right) => right.minutes - left.minutes || left.player_id - right.player_id)
    .slice(0, LINEUP_SHAPE[position]))]));
};

const lineupFor = (lineups: Map<number, SimulationPlayer[]>, club: number): SimulationPlayer[] => {
  const lineup = lineups.get(club) ?? [];
  if (!lineup.some(player => player.position === 1) || !lineup.some(player => player.position > 1)) {
    throw new Error(`Club ${club} needs at least one available goalkeeper and one outfield player`);
  }
  return lineup;
};

const byPosition = (lineup: readonly SimulationPlayer[], position: number): SimulationPlayer[] =>
  lineup.filter(player => player.position === position);

const firstOf = (lineup: readonly SimulationPlayer[], positions: readonly number[]): SimulationPlayer => {
  const player = positions.flatMap(position => byPosition(lineup, position))[0];
  if (!player) throw new Error('Lineup is missing a player for a forced scenario');
  return player;
};

const randomGoal = (random: Random, outfield: readonly SimulationPlayer[]): GoalEvent => {
  const scorer = pickWeighted(random, outfield, player => SCORER_WEIGHTS[player.position] ?? 0) ?? outfield[0]!;
  const assistCandidates = outfield.filter(player => player.player_id !== scorer.player_id);
  const assister = random() < ASSIST_CHANCE && assistCandidates.length
    ? pickWeighted(random, assistCandidates, player => (SCORER_WEIGHTS[player.position] ?? 0) + 1)?.player_id ?? null
    : null;
  return { scorer: scorer.player_id, assister };
};

const simulateSide = ({ random, lineup, forcedGoals, minimumGoals, maximumGoals, forcedRedCard }: {
  random: Random;
  lineup: readonly SimulationPlayer[];
  forcedGoals: readonly GoalEvent[];
  minimumGoals: number;
  maximumGoals: number;
  forcedRedCard: number | null | undefined;
}): Pick<SideOutcome, 'goals' | 'redCard'> => {
  const outfield = lineup.filter(player => player.position > 1);
  const drawn = Math.min(maximumGoals, Math.max(minimumGoals, drawGoals(random), forcedGoals.length));
  const goals = [
    ...forcedGoals,
    ...Array.from({ length: drawn - forcedGoals.length }, () => randomGoal(random, outfield)),
  ];
  const redCard = forcedRedCard !== undefined
    ? forcedRedCard
    : random() < RED_CARD_CHANCE ? outfield[Math.floor(random() * outfield.length)]?.player_id ?? null : null;
  return { goals, redCard };
};

const sideStatistics = ({ fixtureId, lineup, side, conceded }: {
  fixtureId: number;
  lineup: readonly SimulationPlayer[];
  side: Pick<SideOutcome, 'goals' | 'redCard'>;
  conceded: number;
}): SimulatedPlayerStatistic[] => lineup
  .map((player) => {
    const goals = side.goals.filter(goal => goal.scorer === player.player_id).length;
    const assists = side.goals.filter(goal => goal.assister === player.player_id).length;
    const cleanSheet = conceded === 0 && player.position <= 2;
    const redCard = side.redCard === player.player_id;
    return {
      player_id: player.player_id,
      fixture_id: fixtureId,
      goals,
      assists,
      clean_sheet: cleanSheet,
      red_card: redCard,
      points: scoreFixture({ position: player.position, goals, assists, cleanSheet, redCard }),
    };
  })
  .filter(statistic => statistic.goals > 0 || statistic.assists > 0 || statistic.clean_sheet || statistic.red_card);

const simulateFixture = ({ random, fixture, lineups, forced }: {
  random: Random;
  fixture: SimulationFixture;
  lineups: Map<number, SimulationPlayer[]>;
  forced: ForcedOutcome;
}): { fixture: SimulatedFixture; statistics: SimulatedPlayerStatistic[] } => {
  const homeLineup = lineupFor(lineups, fixture.home_team);
  const awayLineup = lineupFor(lineups, fixture.away_team);
  const home = simulateSide({
    random,
    lineup: homeLineup,
    forcedGoals: forced.home?.goals ?? [],
    minimumGoals: 0,
    maximumGoals: GOAL_DISTRIBUTION.length + 3,
    forcedRedCard: forced.home?.redCard,
  });
  const away = simulateSide({
    random,
    lineup: awayLineup,
    forcedGoals: forced.away?.goals ?? [],
    minimumGoals: forced.home?.minimumAwayGoals ?? 0,
    maximumGoals: forced.home?.keepCleanSheet ? 0 : GOAL_DISTRIBUTION.length + 3,
    forcedRedCard: forced.away?.redCard,
  });
  return {
    fixture: { ...fixture, home_team_score: home.goals.length, away_team_score: away.goals.length },
    statistics: [
      ...sideStatistics({ fixtureId: fixture.id, lineup: homeLineup, side: home, conceded: away.goals.length }),
      ...sideStatistics({ fixtureId: fixture.id, lineup: awayLineup, side: away, conceded: home.goals.length }),
    ],
  };
};

const goal = (scorer: SimulationPlayer, assister?: SimulationPlayer): GoalEvent => ({
  scorer: scorer.player_id,
  assister: assister && assister.player_id !== scorer.player_id ? assister.player_id : null,
});

const fixturesInWeek = (fixtures: readonly SimulationFixture[], week: number) => fixtures
  .filter(fixture => fixture.game_week === week)
  .toSorted((left, right) => left.id - right.id);

const planDoubleGameweek = (fixtures: readonly SimulationFixture[], throughGameweek: number) => {
  const blankWeek = Math.max(FIRST_DOUBLE_GAMEWEEK_BLANK, Math.ceil(throughGameweek / 2));
  const doubleWeek = blankWeek + 1;
  if (doubleWeek > throughGameweek) return null;
  const moved = fixturesInWeek(fixtures, blankWeek)[0];
  if (!moved) return null;
  return { movedFixtureId: moved.id, blankWeek, doubleWeek, clubs: [moved.home_team, moved.away_team] };
};

const forcedOutcomes = ({ fixtures, lineups, doubleGameweek }: {
  fixtures: readonly SimulationFixture[];
  lineups: Map<number, SimulationPlayer[]>;
  doubleGameweek: ReturnType<typeof planDoubleGameweek>;
}): Map<number, ForcedOutcome> => {
  const [hatTrickFixture, braceFixture] = fixturesInWeek(fixtures, 1);
  const [cleanSheetRedFixture, redOnlyFixture] = fixturesInWeek(fixtures, 2);
  const [keeperGoalFixture] = fixturesInWeek(fixtures, 3);
  if (!hatTrickFixture || !braceFixture || !cleanSheetRedFixture || !redOnlyFixture || !keeperGoalFixture) {
    throw new Error('The scenario plan needs at least two fixtures in each of gameweeks 1 and 2, and one in gameweek 3');
  }

  const homeOf = (fixture: SimulationFixture) => lineupFor(lineups, fixture.home_team);
  const hatTrickLineup = homeOf(hatTrickFixture);
  const braceLineup = homeOf(braceFixture);
  const keeperLineup = homeOf(keeperGoalFixture);
  const doubleScorer = doubleGameweek ? firstOf(lineupFor(lineups, doubleGameweek.clubs[0]!), [4, 3, 2]) : null;
  const doubleFixtures = doubleGameweek
    ? fixturesInWeek(fixtures, doubleGameweek.doubleWeek)
        .filter(fixture => fixture.home_team === doubleGameweek.clubs[0] || fixture.away_team === doubleGameweek.clubs[0])
    : [];

  const entries: [number, ForcedOutcome][] = [
    [hatTrickFixture.id, { home: { goals: Array.from({ length: 3 }, () => goal(firstOf(hatTrickLineup, [4, 3]), firstOf(hatTrickLineup, [3, 2]))) } }],
    [braceFixture.id, { home: { goals: Array.from({ length: 2 }, () => goal(firstOf(braceLineup, [3, 4]), firstOf(braceLineup, [4, 2]))) } }],
    [cleanSheetRedFixture.id, { home: { keepCleanSheet: true, redCard: firstOf(homeOf(cleanSheetRedFixture), [2]).player_id } }],
    [redOnlyFixture.id, { home: { minimumAwayGoals: 1, redCard: firstOf(homeOf(redOnlyFixture), [2]).player_id }, away: { redCard: null } }],
    [keeperGoalFixture.id, { home: { goals: [goal(firstOf(keeperLineup, [1]))] } }],
    ...doubleFixtures.map((fixture): [number, ForcedOutcome] => {
      const scorerIsHome = fixture.home_team === doubleGameweek?.clubs[0];
      const forcedGoal = doubleScorer ? [goal(doubleScorer)] : [];
      return [fixture.id, scorerIsHome ? { home: { goals: forcedGoal } } : { away: { goals: forcedGoal } }];
    }),
  ];
  return new Map(entries);
};

const buildSquad = ({ random, pool, budget, teamLabel }: {
  random: Random;
  pool: readonly SimulationPlayer[];
  budget: number;
  teamLabel: string;
}): SimulationPlayer[] => {
  const cheapest = (position: number) => Math.min(...pool.filter(player => player.position === position).map(player => player.cost));
  return FORMATION.reduce<SimulationPlayer[]>((squad, position, slotIndex) => {
    const spent = squad.reduce((total, player) => total + player.cost, 0);
    const reserved = FORMATION.slice(slotIndex + 1).reduce((total, remaining) => total + cheapest(remaining), 0);
    const clubCounts = squad.reduce((counts, player) => counts.set(player.club, (counts.get(player.club) ?? 0) + 1), new Map<number, number>());
    const choice = shuffle(random, pool.filter(player => player.position === position)).find(player =>
      !squad.some(selected => selected.player_id === player.player_id)
      && (clubCounts.get(player.club) ?? 0) < MAX_PLAYERS_PER_CLUB
      && spent + player.cost + reserved <= budget);
    if (!choice) throw new Error(`Could not build a valid squad for ${teamLabel} within £${budget.toFixed(1)}`);
    return [...squad, choice];
  }, []);
};

const selectionPool = (players: readonly SimulationPlayer[], lineups: Map<number, SimulationPlayer[]>): SimulationPlayer[] => {
  const starters = new Set([...lineups.values()].flat().map(player => player.player_id));
  return players.filter(player => player.available && starters.has(player.player_id));
};

const buildTeams = ({ random, options, pool }: {
  random: Random;
  options: SimulationOptions;
  pool: readonly SimulationPlayer[];
}) => {
  const teams = Array.from({ length: options.teamCount }, (_, index) => {
    const teamId = index + 1;
    const allowedTransfers = teamId % 2 === 0;
    const label = `Simulated XI ${teamId}`;
    const squad = buildSquad({ random, pool, budget: allowedTransfers ? TRANSFER_BUDGET : STANDARD_BUDGET, teamLabel: label });
    return { teamId, allowedTransfers, label, squad };
  });

  const draftedPlayers = teams.flatMap(team => team.squad.map((player, slotIndex): SimulatedDraftedPlayer => ({
    drafted_player_id: ((team.teamId - 1) * FORMATION.length) + slotIndex + 1,
    drafted_team: team.teamId,
    drafted_player: player.player_id,
  })));

  const transfers = teams.flatMap((team) => {
    if (!team.allowedTransfers || options.throughGameweek < 2) return [];
    const transferCount = 1 + Math.floor(random() * 2);
    return Array.from({ length: transferCount }, (_, transferIndex) => ({ team, transferIndex }));
  }).reduce<{ transfers: SimulatedDraftedTransfer[]; squads: Map<number, SimulationPlayer[]> }>((state, { team, transferIndex }) => {
    const squad = state.squads.get(team.teamId) ?? team.squad;
    const slotIndex = Math.floor(random() * squad.length);
    const outgoing = squad[slotIndex]!;
    const spent = squad.reduce((total, player) => total + player.cost, 0);
    const clubCounts = squad.reduce((counts, player) => counts.set(player.club, (counts.get(player.club) ?? 0) + 1), new Map<number, number>());
    const incoming = shuffle(random, pool.filter(player => player.position === outgoing.position)).find(player =>
      !squad.some(selected => selected.player_id === player.player_id)
      && (player.club === outgoing.club || (clubCounts.get(player.club) ?? 0) < MAX_PLAYERS_PER_CLUB)
      && spent - outgoing.cost + player.cost <= TRANSFER_BUDGET);
    if (!incoming) return state;
    const earliestWeek = 2 + transferIndex * Math.max(1, Math.floor(options.throughGameweek / 3));
    const transferWeek = Math.min(options.throughGameweek, earliestWeek + Math.floor(random() * Math.max(1, Math.floor(options.throughGameweek / 3))));
    const priorWeeks = state.transfers
      .filter(transfer => transfer.drafted_player === ((team.teamId - 1) * FORMATION.length) + slotIndex + 1)
      .map(transfer => transfer.transfer_week);
    if (priorWeeks.some(week => week >= transferWeek)) return state;
    return {
      transfers: [...state.transfers, {
        drafted_transfer_id: state.transfers.length + 1,
        drafted_player: ((team.teamId - 1) * FORMATION.length) + slotIndex + 1,
        player_id: incoming.player_id,
        transfer_week: transferWeek,
      }],
      squads: new Map(state.squads).set(team.teamId, squad.map((player, index) => index === slotIndex ? incoming : player)),
    };
  }, { transfers: [], squads: new Map() });

  const draftedTeams = teams.map((team): SimulatedDraftedTeam => {
    const finalSquad = transfers.squads.get(team.teamId) ?? team.squad;
    return {
      drafted_team_id: team.teamId,
      team_name: team.label,
      team_owner: `Simulated Owner ${team.teamId}`,
      team_email: `team-${team.teamId}@${options.emailDomain}`,
      allowed_transfers: team.allowedTransfers,
      active_season: options.season,
      allow_communication: false,
      edited_count: 0,
      total_team_value: Math.round(finalSquad.reduce((total, player) => total + player.cost, 0) * 10) / 10,
    };
  });

  return { draftedTeams, draftedPlayers, draftedTransfers: transfers.transfers };
};

export const calculateExpectedWeekly = ({ draftedTeams, draftedPlayers, draftedTransfers, fixtures, playerStatistics, throughGameweek }: {
  draftedTeams: readonly SimulatedDraftedTeam[];
  draftedPlayers: readonly SimulatedDraftedPlayer[];
  draftedTransfers: readonly SimulatedDraftedTransfer[];
  fixtures: readonly SimulationFixture[];
  playerStatistics: readonly SimulatedPlayerStatistic[];
  throughGameweek: number;
}): WeeklyTotals[] => {
  const fixtureWeeks = new Map(fixtures.map(fixture => [fixture.id, fixture.game_week]));
  const activePlayer = (slot: SimulatedDraftedPlayer, week: number) => draftedTransfers
    .filter(transfer => transfer.drafted_player === slot.drafted_player_id && transfer.transfer_week <= week)
    .toSorted((left, right) => right.transfer_week - left.transfer_week)[0]?.player_id ?? slot.drafted_player;

  return draftedTeams.flatMap(team => Array.from({ length: throughGameweek }, (_, index) => {
    const week = index + 1;
    const players = draftedPlayers.filter(slot => slot.drafted_team === team.drafted_team_id).map(slot => activePlayer(slot, week));
    const rows = playerStatistics.filter(row => fixtureWeeks.get(row.fixture_id) === week && players.includes(row.player_id));
    return {
      team: team.drafted_team_id,
      week,
      points: rows.reduce((total, row) => total + row.points, 0),
      goals: rows.reduce((total, row) => total + row.goals, 0),
      assists: rows.reduce((total, row) => total + row.assists, 0),
      clean_sheets: rows.filter(row => row.clean_sheet).length,
      red_cards: rows.filter(row => row.red_card).length,
    };
  }));
};

const findWeeklyWinnerTie = (weekly: readonly WeeklyTotals[], throughGameweek: number) => Array
  .from({ length: throughGameweek }, (_, index) => index + 1)
  .map((week) => {
    const rows = weekly.filter(row => row.week === week);
    const top = Math.max(...rows.map(row => row.points));
    return { week, points: top, teams: rows.filter(row => row.points === top).map(row => row.team) };
  })
  .find(result => result.teams.length > 1) ?? null;

const requireStatistic = (statistics: readonly SimulatedPlayerStatistic[], predicate: (row: SimulatedPlayerStatistic) => boolean, label: string) => {
  const statistic = statistics.find(predicate);
  if (!statistic) throw new Error(`The simulation did not produce the ${label} scenario`);
  return statistic;
};

const simulateOnce = ({ options, players, fixtures, seed }: {
  options: SimulationOptions;
  players: readonly SimulationPlayer[];
  fixtures: readonly SimulationFixture[];
  seed: number;
}): SeasonSimulation => {
  const random = createRandom(seed);
  const lineups = buildLineups(players);
  const plannedDouble = planDoubleGameweek(fixtures, options.throughGameweek);
  const scheduled = fixtures.map(fixture => fixture.id === plannedDouble?.movedFixtureId
    ? { ...fixture, game_week: plannedDouble.doubleWeek }
    : fixture);
  const forced = forcedOutcomes({ fixtures: scheduled, lineups, doubleGameweek: plannedDouble });
  const played = scheduled
    .toSorted((left, right) => left.game_week - right.game_week || left.id - right.id)
    .map(fixture => fixture.game_week <= options.throughGameweek
      ? simulateFixture({ random, fixture, lineups, forced: forced.get(fixture.id) ?? {} })
      : { fixture: { ...fixture, home_team_score: null, away_team_score: null }, statistics: [] });
  const playerStatistics = played.flatMap(result => result.statistics);
  const simulatedFixtures = played.map(result => result.fixture).toSorted((left, right) => left.id - right.id);
  const teams = buildTeams({ random, options, pool: selectionPool(players, lineups) });
  const expectedWeekly = calculateExpectedWeekly({ ...teams, fixtures: simulatedFixtures, playerStatistics, throughGameweek: options.throughGameweek });
  const positionOf = new Map(players.map(player => [player.player_id, player.position]));
  const doubleScorer = plannedDouble
    ? firstOf(lineupFor(lineups, plannedDouble.clubs[0]!), [4, 3, 2]).player_id
    : null;

  return {
    seed,
    fixtures: simulatedFixtures,
    playerStatistics,
    ...teams,
    expectedWeekly,
    scenarios: {
      hatTrick: requireStatistic(playerStatistics, row => row.goals >= 3, 'hat-trick'),
      brace: requireStatistic(playerStatistics, row => row.goals === 2, 'brace'),
      cleanSheetWithRedCard: requireStatistic(playerStatistics, row => row.clean_sheet && row.red_card && positionOf.get(row.player_id) === 2, 'clean sheet with red card'),
      redCardOnly: requireStatistic(playerStatistics, row => row.red_card && !row.clean_sheet && row.goals === 0 && row.assists === 0, 'red card only'),
      goalkeeperGoal: requireStatistic(playerStatistics, row => row.goals > 0 && positionOf.get(row.player_id) === 1, 'goalkeeper goal'),
      doubleGameweek: plannedDouble && doubleScorer !== null ? { ...plannedDouble, scorer: doubleScorer } : null,
      weeklyWinnerTie: findWeeklyWinnerTie(expectedWeekly, options.throughGameweek),
    },
  };
};

export const validateSimulationOptions = (options: SimulationOptions): void => {
  if (!Number.isInteger(options.throughGameweek) || options.throughGameweek < 3 || options.throughGameweek > 38) {
    throw new Error('Simulate through a gameweek from 3 to 38');
  }
  if (!Number.isInteger(options.teamCount) || options.teamCount < 2 || options.teamCount > 200) {
    throw new Error('Team count must be an integer from 2 to 200');
  }
  if (!Number.isInteger(options.seed) || options.seed < 0) {
    throw new Error('Seed must be a non-negative integer');
  }
  if (!/^\d{2}-\d{2}$/.test(options.season)) {
    throw new Error('Season must look like 26-27');
  }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.test$/.test(options.emailDomain)) {
    throw new Error('Simulated team emails must use a reserved .test domain');
  }
};

export const simulateSeason = ({ options, players, fixtures }: {
  options: SimulationOptions;
  players: readonly SimulationPlayer[];
  fixtures: readonly SimulationFixture[];
}): SeasonSimulation => {
  validateSimulationOptions(options);
  const seeds = Array.from({ length: TIE_SEARCH_ATTEMPTS }, (_, attempt) => options.seed + attempt);
  const tiedSeed = seeds.find(seed => simulateOnce({ options, players, fixtures, seed }).scenarios.weeklyWinnerTie);
  return simulateOnce({ options, players, fixtures, seed: tiedSeed ?? options.seed });
};
