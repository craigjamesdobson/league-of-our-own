import { describe, expect, it } from 'vitest';
import { createMockPlayer } from '@/tests/factories/players';
import {
  mapPlayerSeasonStatistics,
  mergePlayersWithSeasonStatistics,
} from '@/stores/players';

describe('mergePlayersWithSeasonStatistics', () => {
  it('uses app-owned season totals for displayed player stats', () => {
    const player = createMockPlayer({
      player_id: 1,
      goals_scored: 99,
      assists: 99,
      clean_sheets: 99,
      red_cards: 99,
    });

    const [result] = mergePlayersWithSeasonStatistics([player], [
      {
        player_id: 1,
        goals: 3,
        assists: 1,
        clean_sheets: 1,
        red_cards: 1,
        points: 18,
      },
    ]);

    expect(result).toMatchObject({
      player_id: 1,
      goals_scored: 99,
      assists: 99,
      clean_sheets: 99,
      red_cards: 99,
      season_goals: 3,
      season_assists: 1,
      season_clean_sheets: 1,
      season_red_cards: 1,
      season_points: 18,
    });
  });

  it('defaults season statistics to zero when a player has no statistics rows', () => {
    const [result] = mergePlayersWithSeasonStatistics([
      createMockPlayer({ player_id: 2 }),
    ], []);

    expect(result).toMatchObject({
      player_id: 2,
      season_goals: 0,
      season_assists: 0,
      season_clean_sheets: 0,
      season_red_cards: 0,
      season_points: 0,
    });
  });

  it('merges previous-season statistics by player id', () => {
    const [result] = mergePlayersWithSeasonStatistics([
      createMockPlayer({ player_id: 3 }),
    ], [], [{
      player_id: 3,
      previous_season_goals: 8,
      previous_season_assists: 5,
      previous_season_clean_sheets: 10,
      previous_season_red_cards: 1,
      previous_season_points: 127,
      previous_season_minutes: 2790,
    }]);

    expect(result).toMatchObject({
      player_id: 3,
      previous_season_goals: 8,
      previous_season_assists: 5,
      previous_season_clean_sheets: 10,
      previous_season_red_cards: 1,
      previous_season_points: 127,
      previous_season_minutes: 2790,
    });
  });
});

describe('mapPlayerSeasonStatistics', () => {
  it('keys each player\'s season totals by player id', () => {
    const totals = mapPlayerSeasonStatistics([
      { player_id: 3, goals: 10, assists: 2, clean_sheets: 0, red_cards: 1, points: 41 },
      { player_id: 4, goals: 0, assists: 0, clean_sheets: 5, red_cards: 0, points: 10 },
    ]);

    expect(totals.get(3)).toEqual({
      season_goals: 10,
      season_assists: 2,
      season_clean_sheets: 0,
      season_red_cards: 1,
      season_points: 41,
    });
    expect(totals.get(4)?.season_clean_sheets).toBe(5);
  });
});
