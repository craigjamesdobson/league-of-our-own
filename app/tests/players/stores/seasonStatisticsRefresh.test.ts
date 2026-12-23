import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLeagueDataChanges } from '~/composables/useLeagueDataChanges';
import { mergePlayersWithSeasonStatistics, usePlayerStore } from '~/stores/players';
import { createMockPlayer } from '~/tests/factories';

type StatisticsResponse = { data: ReturnType<typeof totals>[] | null; error: { message: string } | null };

const { readStatistics } = vi.hoisted(() => ({ readStatistics: vi.fn() }));
mockNuxtImport('useSupabaseClient', () => () => ({
  from: () => ({ select: readStatistics }),
}));

const totals = (points: number) => ({
  player_id: 1, goals: 1, assists: 0, clean_sheets: 0, red_cards: 0, points,
});

const setupStore = () => {
  const store = usePlayerStore();
  store.players = mergePlayersWithSeasonStatistics([createMockPlayer({ player_id: 1 })], [totals(3)]);
  return store;
};

describe('season totals after a fixture is saved', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.resetAllMocks();
  });

  afterEach(() => {
    usePlayerStore().$dispose();
  });

  it('refreshes the loaded players', async () => {
    const store = setupStore();
    readStatistics.mockResolvedValue({ data: [totals(9)], error: null });

    useLeagueDataChanges().notifyPlayerStatisticsChanged();
    await flushPromises();

    expect(store.players[0]?.season_points).toBe(9);
  });

  it('resets a player whose statistics were removed', async () => {
    const store = setupStore();
    readStatistics.mockResolvedValue({ data: [], error: null });

    useLeagueDataChanges().notifyPlayerStatisticsChanged();
    await flushPromises();

    expect(store.players[0]?.season_points).toBe(0);
  });

  it('keeps the current totals when the refresh fails', async () => {
    const store = setupStore();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    readStatistics.mockResolvedValue({ data: null, error: { message: 'Network error' } });

    useLeagueDataChanges().notifyPlayerStatisticsChanged();
    await flushPromises();

    expect(store.players[0]?.season_points).toBe(3);
  });

  it('ignores an older refresh that finishes last', async () => {
    const store = setupStore();
    const pending: Array<(response: StatisticsResponse) => void> = [];
    readStatistics.mockImplementation(() => new Promise<StatisticsResponse>((resolve) => {
      pending.push(resolve);
    }));
    const { notifyPlayerStatisticsChanged } = useLeagueDataChanges();

    notifyPlayerStatisticsChanged();
    await flushPromises();
    notifyPlayerStatisticsChanged();
    await flushPromises();
    expect(pending).toHaveLength(2);
    pending[1]!({ data: [totals(12)], error: null });
    pending[0]!({ data: [totals(6)], error: null });
    await flushPromises();

    expect(store.players[0]?.season_points).toBe(12);
  });
});
