import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime';
import { DOMWrapper, flushPromises } from '@vue/test-utils';
import { defineComponent, type PropType } from 'vue';
import type { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TransferRequestForm from '~/components/TransferRequestForm.vue';
import DraftedPlayerEditDialog from '~/components/Drafted/DraftedPlayerEditDialog.vue';
import type { PlayerWithSeasonStatistics } from '~/types/Player';
import type { TransferHistory, TransferRequest } from '~/types/TransferRequest';
import {
  createMockDraftedPlayerWithWeeklyStats,
  createMockDraftedTeam,
  createMockPlayer,
} from '~/tests/factories';

const { requestTransfer, playerStore, applyTransfer, addToast, getCurrentGameweek } = vi.hoisted(() => {
  const players: PlayerWithSeasonStatistics[] = [];
  return {
    requestTransfer: vi.fn(),
    playerStore: { players },
    applyTransfer: vi.fn(),
    addToast: vi.fn(),
    getCurrentGameweek: vi.fn(),
  };
});

const { nuxtFetch } = vi.hoisted(() => ({ nuxtFetch: vi.fn() }));

mockNuxtImport('$fetch', () => nuxtFetch);
mockNuxtImport('usePlayerStore', () => () => playerStore);
mockNuxtImport('useDraftedTeamsStore', () => () => ({ addNewTransfer: applyTransfer }));
mockNuxtImport('useAppSettings', () => () => ({ getCurrentGameweek }));
vi.mock('@nuxt/ui/composables', async importOriginal => ({
  ...await importOriginal<typeof import('@nuxt/ui/composables')>(),
  useToast: () => ({ add: addToast }),
}));

const SlotStub = defineComponent({
  template: '<div><slot /><slot name="body" /><slot name="content" /></div>',
});

const FormStub = defineComponent({
  props: {
    schema: { type: Object as PropType<z.ZodType>, required: true },
    state: { type: Object, required: true },
  },
  emits: ['submit'],
  setup(props, { emit }) {
    const submit = () => {
      const parsed = props.schema.safeParse(props.state);
      if (parsed.success) emit('submit', { data: parsed.data });
    };
    return { submit };
  },
  template: '<form @submit.prevent="submit"><slot /></form>',
});

const ButtonStub = defineComponent({
  props: { label: { type: String, default: '' } },
  template: '<button>{{ label }}<slot /></button>',
});

const TurnstileStub = defineComponent({
  emits: ['update:modelValue'],
  template: '<button type="button" data-testid="security-check" @click="$emit(\'update:modelValue\', \'verified-test-token\')">Complete security check</button>',
});

const TransferWeekInputStub = defineComponent({
  props: { modelValue: { type: Number, required: true } },
  emits: ['update:modelValue'],
  template: '<input type="number" :value="modelValue">',
});

const replacementEditorStubs = {
  UModal: SlotStub,
  UForm: FormStub,
  UFormField: SlotStub,
  UButton: ButtonStub,
  USelectMenu: defineComponent({
    props: { items: { type: Array, default: () => [] } },
    emits: ['update:modelValue'],
    template: '<button type="button" data-testid="replacement" @click="$emit(\'update:modelValue\', items[0])">Choose replacement</button>',
  }),
  UInputNumber: TransferWeekInputStub,
  DraftedPlayer: true,
};

const firstOutgoing = createMockDraftedPlayerWithWeeklyStats({
  drafted_player_id: 11,
  data: createMockPlayer({ player_id: 1, web_name: 'First outgoing', cost: 5 }),
});
const secondOutgoing = createMockDraftedPlayerWithWeeklyStats({
  drafted_player_id: 12,
  data: createMockPlayer({ player_id: 2, web_name: 'Second outgoing', cost: 5 }),
});
const createSelectionPlayer = (overrides: Parameters<typeof createMockPlayer>[0]): PlayerWithSeasonStatistics => ({
  ...createMockPlayer(overrides),
  season_goals: 0,
  season_assists: 0,
  season_clean_sheets: 0,
  season_red_cards: 0,
  season_points: 0,
});
const firstIncoming = createSelectionPlayer({ player_id: 3, web_name: 'First incoming', cost: 5 });
const secondIncoming = createSelectionPlayer({ player_id: 4, web_name: 'Second incoming', cost: 5 });
const team = createMockDraftedTeam({
  allowed_transfers: true,
  players: [firstOutgoing, secondOutgoing],
});

const mountRequest = (options: {
  transferHistory?: TransferHistory;
  transferCounts?: { beforeJanuary: number; afterJanuary: number };
  pendingRequest?: TransferRequest;
} = {}) => mountSuspended(TransferRequestForm, {
  props: {
    teams: [team],
    players: [firstIncoming, secondIncoming],
    teamKey: team.key,
    activeGameweek: 4,
    targetGameweek: 5,
    compact: true,
    transferCounts: { [team.drafted_team_id]: options.transferCounts ?? { beforeJanuary: 0, afterJanuary: 0 } },
    transferHistory: options.transferHistory ?? { beforeJanuary: [], afterJanuary: [] },
    pendingRequest: options.pendingRequest,
  },
  global: {
    stubs: {
      UForm: FormStub,
      UButton: ButtonStub,
      UAlert: defineComponent({
        props: { description: { type: String, default: '' } },
        template: '<div>{{ description }}</div>',
      }),
      UBadge: SlotStub,
      UPopover: SlotStub,
      UTooltip: SlotStub,
      UIcon: true,
      NuxtTurnstile: TurnstileStub,
    },
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentGameweek.mockResolvedValue(4);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-07T12:00:00Z'));
  requestTransfer.mockResolvedValue({ emailsSent: true });
  nuxtFetch.mockImplementation(requestTransfer);
});

afterEach(() => {
  vi.useRealTimers();
  nuxtFetch.mockReset();
});

describe('transfer request selections', () => {
  it.each([
    { date: '2026-10-07T12:00:00Z', slot: 2, beforeJanuary: 1, afterJanuary: 0 },
    { date: '2027-02-07T12:00:00Z', slot: 2, beforeJanuary: 0, afterJanuary: 1 },
  ])('clears the remaining selection after a completed transfer on $date', async ({ date, slot, beforeJanuary, afterJanuary }) => {
    vi.setSystemTime(new Date(date));
    const completed = { playerOut: 'Previous outgoing', playerIn: 'Previous incoming', transferWeek: 3 };
    const wrapper = await mountRequest({
      transferCounts: { beforeJanuary, afterJanuary },
      transferHistory: {
        beforeJanuary: beforeJanuary ? [completed] : [],
        afterJanuary: afterJanuary ? [completed] : [],
      },
    });
    wrapper.vm.addTransferSelection(11, firstIncoming);
    await flushPromises();
    await wrapper.get(`[aria-label="Clear transfer ${slot}"]`).trigger('click');

    expect(wrapper.text()).not.toContain('First incoming');
    expect(wrapper.find('[aria-label^="Clear transfer"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps the second transfer submittable when the first selection is removed', async () => {
    const wrapper = await mountRequest();
    wrapper.vm.addTransferSelection(11, firstIncoming);
    wrapper.vm.addTransferSelection(12, secondIncoming);
    await flushPromises();
    await wrapper.get('[aria-label="Clear transfer 1"]').trigger('click');
    await wrapper.get('[data-testid="security-check"]').trigger('click');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(requestTransfer).toHaveBeenCalledWith('/api/transfer-request', expect.objectContaining({
      body: expect.objectContaining({
        firstPlayerOutId: 12,
        firstPlayerInId: 4,
        firstPlayerOut: 'Second outgoing',
        firstPlayerIn: 'Second incoming',
        secondPlayerOutId: null,
        secondPlayerInId: null,
      }),
    }));
    wrapper.unmount();
  });

  it('clears the remaining selection after the first of two selections is removed', async () => {
    const wrapper = await mountRequest();
    wrapper.vm.addTransferSelection(11, firstIncoming);
    wrapper.vm.addTransferSelection(12, secondIncoming);
    await flushPromises();
    await wrapper.get('[aria-label="Clear transfer 1"]').trigger('click');
    await wrapper.get('[aria-label="Clear transfer 1"]').trigger('click');

    expect(wrapper.text()).not.toContain('Second incoming');
    expect(wrapper.find('[aria-label^="Clear transfer"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('blocks an over-budget request until a second replacement balances it', async () => {
    const upgrade = createSelectionPlayer({ player_id: 3, web_name: 'Upgrade', cost: 7 });
    const downgrade = createSelectionPlayer({ player_id: 4, web_name: 'Downgrade', cost: 3 });
    const wrapper = await mountRequest();
    await wrapper.setProps({
      teams: [{
        ...team,
        players: [
          ...team.players,
          createMockDraftedPlayerWithWeeklyStats({ drafted_player_id: 15, data: createMockPlayer({ player_id: 15, cost: 75 }) }),
        ],
      }],
      players: [upgrade, downgrade],
    });
    wrapper.vm.addTransferSelection(11, upgrade);
    await flushPromises();
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="security-check"]').trigger('click');
    await wrapper.get('form').trigger('submit');
    expect(requestTransfer).not.toHaveBeenCalled();

    wrapper.vm.addTransferSelection(12, downgrade);
    await flushPromises();
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(requestTransfer).toHaveBeenCalledWith('/api/transfer-request', expect.objectContaining({
      body: expect.objectContaining({ firstPlayerInId: 3, secondPlayerInId: 4 }),
    }));
    wrapper.unmount();
  });

  it('retains the saved transfer number when cancelling a request after a used allowance slot', async () => {
    const wrapper = await mountRequest({
      transferCounts: { beforeJanuary: 1, afterJanuary: 0 },
      transferHistory: {
        beforeJanuary: [{ playerOut: 'Previous outgoing', playerIn: 'Previous incoming', transferWeek: 3 }],
        afterJanuary: [],
      },
      pendingRequest: {
        transfer_request_id: 21,
        drafted_team_id: team.drafted_team_id,
        active_season: team.active_season,
        requester_name: team.team_owner,
        requester_email: team.team_email,
        target_gameweek: 5,
        status: 'pending',
        created_at: '2026-10-07T12:00:00Z',
        cancelled_at: null,
        reviewed_at: null,
        reviewed_by: null,
        items: [{
          transfer_request_item_id: 31,
          transfer_request_id: 21,
          transfer_number: 1,
          drafted_player_id: 11,
          player_id: 3,
          player_out: 'First outgoing',
          player_in: 'First incoming',
        }],
      },
    });
    expect(wrapper.find('[aria-label="Remove transfer 2"]').exists()).toBe(true);
    const confirmation = wrapper.findAll('button').find(button => button.text() === 'Yes, remove transfer');
    expect(confirmation).toBeDefined();
    await confirmation?.trigger('click');
    await flushPromises();

    expect(requestTransfer).toHaveBeenCalledWith(
      `/api/team-management/${team.key}/transfer-request/item-cancel`,
      expect.objectContaining({ body: { transferRequestId: 21, transferNumber: 1 } }),
    );
    wrapper.unmount();
  });

  it.each([
    { beforeJanuary: 0, afterJanuary: 2, selected: 2, canSubmit: true },
    { beforeJanuary: 1, afterJanuary: 2, selected: 1, canSubmit: true },
    { beforeJanuary: 1, afterJanuary: 2, selected: 2, canSubmit: false },
    { beforeJanuary: 2, afterJanuary: 2, selected: 1, canSubmit: false },
  ])('checks the carried season allowance for $beforeJanuary + $afterJanuary used and $selected selected', async ({ beforeJanuary, afterJanuary, selected, canSubmit }) => {
    vi.setSystemTime(new Date('2027-02-07T12:00:00Z'));
    const history = (count: number, prefix: string) => Array.from({ length: count }, (_, index) => ({
      playerOut: `${prefix} outgoing ${index + 1}`,
      playerIn: `${prefix} incoming ${index + 1}`,
      transferWeek: 3,
    }));
    const wrapper = await mountRequest({
      transferCounts: { beforeJanuary, afterJanuary },
      transferHistory: {
        beforeJanuary: history(beforeJanuary, 'Before January'),
        afterJanuary: history(afterJanuary, 'After January'),
      },
    });
    wrapper.vm.addTransferSelection(11, firstIncoming);
    if (selected === 2) wrapper.vm.addTransferSelection(12, secondIncoming);
    await flushPromises();

    expect(wrapper.get('button[type="submit"]').attributes('disabled') === undefined).toBe(canSubmit);
    await wrapper.get('[data-testid="security-check"]').trigger('click');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(requestTransfer.mock.calls.length).toBe(canSubmit ? 1 : 0);
    wrapper.unmount();
  });

  it.each([3, 4])('shows all %i completed January transfers and the remaining allowance', async (used) => {
    vi.setSystemTime(new Date('2027-02-07T12:00:00Z'));
    const wrapper = await mountRequest({
      transferCounts: { beforeJanuary: 0, afterJanuary: used },
      transferHistory: {
        beforeJanuary: [],
        afterJanuary: Array.from({ length: used }, (_, index) => ({
          playerOut: `Outgoing ${index + 1}`,
          playerIn: `January replacement ${index + 1}`,
          transferWeek: 3,
        })),
      },
    });
    expect(wrapper.text()).toContain(`January replacement ${used}`);
    wrapper.vm.addTransferSelection(11, firstIncoming);
    await flushPromises();
    expect(wrapper.find('[aria-label="Clear transfer 4"]').exists()).toBe(used === 3);
    expect(wrapper.get('button[type="submit"]').attributes('disabled') === undefined).toBe(used === 3);
    wrapper.unmount();
  });
});

describe('manual replacement player identification', () => {
  it('finds a replacement by numeric ID and keeps the ID visible after selection', async () => {
    const identifiedPlayer = createSelectionPlayer({ player_id: 123, web_name: 'Identified replacement' });
    const draftedPlayer = createMockDraftedPlayerWithWeeklyStats({ ...firstOutgoing, transfers: [] });
    const manualTeam = createMockDraftedTeam({ allowed_transfers: true, players: [draftedPlayer, secondOutgoing] });
    applyTransfer.mockResolvedValue([{ drafted_transfer_id: 101 }]);
    playerStore.players = [
      identifiedPlayer,
      createSelectionPlayer({ player_id: 456, web_name: 'Other replacement' }),
    ];
    const wrapper = await mountSuspended(DraftedPlayerEditDialog, {
      attachTo: document.body,
      props: {
        visible: true,
        draftedPlayer,
        team: manualTeam,
        editable: true,
      },
      global: {
        stubs: {
          ...replacementEditorStubs,
          USelectMenu: false,
          Teleport: false,
        },
      },
    });

    await wrapper.get('button[aria-haspopup="listbox"]').trigger('click');
    await flushPromises();
    const popup = new DOMWrapper(document.body);
    await popup.get('input[placeholder="Search players..."]').setValue('123');
    await flushPromises();

    const options = popup.findAll('[role="option"]');
    expect(options).toHaveLength(1);
    const identifiedOption = popup.get('[role="option"]');
    expect(identifiedOption.text()).toContain('Identified replacement');
    expect(identifiedOption.text()).toContain('123');
    expect(identifiedOption.text()).not.toContain('ID 123');
    expect(identifiedOption.text()).not.toContain('·');
    await identifiedOption.trigger('click');
    await flushPromises();
    expect(wrapper.get('button[aria-haspopup="listbox"]').text()).toContain('123');
    expect(wrapper.get('button[aria-haspopup="listbox"]').text()).not.toContain('ID 123');

    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(applyTransfer).toHaveBeenCalledWith([{
      drafted_player: 11,
      player_id: 123,
      transfer_week: 4,
    }]);
    expect(draftedPlayer.transfers).toEqual([expect.objectContaining({
      drafted_transfer_id: 101,
      data: expect.objectContaining({ player_id: 123 }),
    })]);
    wrapper.unmount();
  });
});

describe('replacement selection budget', () => {
  it.each([
    { label: 'uses an earlier scheduled downgrade to fund an upgrade', liveValue: 85, scheduledCost: 3, editScheduledSlot: false, expectedValue: 85, disabled: false },
    { label: 'counts an earlier scheduled upgrade to block an over-budget pair', liveValue: 83, scheduledCost: 7, editScheduledSlot: false, expectedValue: 87, disabled: true },
    { label: 'uses the outgoing player price effective in the selected week', liveValue: 85, scheduledCost: 3, editScheduledSlot: true, expectedValue: 87, disabled: true },
  ])('$label and excludes replacements after the selected week', async ({ liveValue, scheduledCost, editScheduledSlot, expectedValue, disabled }) => {
    getCurrentGameweek.mockResolvedValue(7);
    const replacement = createSelectionPlayer({ player_id: 99, web_name: 'Upgrade', cost: 7 });
    playerStore.players = [replacement];
    const scheduledOutgoing = createMockDraftedPlayerWithWeeklyStats({
      ...firstOutgoing,
      transfers: [
        { drafted_transfer_id: 91, transfer_week: 8, data: createMockPlayer({ player_id: 91, cost: scheduledCost }), selected: false },
        { drafted_transfer_id: 92, transfer_week: 9, data: createMockPlayer({ player_id: 92, cost: 1 }), selected: false },
      ],
    });
    const futureTeam = createMockDraftedTeam({
      allowed_transfers: true,
      players: [
        scheduledOutgoing,
        secondOutgoing,
        createMockDraftedPlayerWithWeeklyStats({ drafted_player_id: 15, data: createMockPlayer({ player_id: 15, cost: liveValue - 10 }) }),
      ],
    });
    const wrapper = await mountSuspended(DraftedPlayerEditDialog, {
      props: {
        visible: true,
        draftedPlayer: editScheduledSlot ? scheduledOutgoing : secondOutgoing,
        team: futureTeam,
        editable: true,
        activeGameweek: 7,
      },
      global: { stubs: replacementEditorStubs },
    });
    wrapper.getComponent(TransferWeekInputStub).vm.$emit('update:modelValue', 8);
    await flushPromises();
    await wrapper.get('[data-testid="replacement"]').trigger('click');

    expect(wrapper.text()).toMatch(new RegExp(`With New Transfer:\\s*£${expectedValue}\\.0m`));
    expect(wrapper.get('button[type="submit"]').attributes('disabled') !== undefined).toBe(disabled);
    expect(applyTransfer).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it.each([false, true])('preserves the manual week and separate request target in request mode %s', async (requestMode) => {
    getCurrentGameweek.mockResolvedValue(7);
    playerStore.players = [firstIncoming];
    const wrapper = await mountSuspended(DraftedPlayerEditDialog, {
      props: {
        visible: true,
        draftedPlayer: firstOutgoing,
        team,
        requestMode,
        editable: !requestMode,
        targetGameweek: 8,
      },
      global: { stubs: replacementEditorStubs },
    });

    if (requestMode) {
      expect(wrapper.findComponent(TransferWeekInputStub).exists()).toBe(false);
      expect(wrapper.text()).toContain('Gameweek 8');
      await wrapper.get('[data-testid="replacement"]').trigger('click');
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('requestTransfer')).toEqual([[expect.objectContaining(firstIncoming)]]);
      expect(applyTransfer).not.toHaveBeenCalled();
    }
    else {
      expect(wrapper.getComponent(TransferWeekInputStub).props('modelValue')).toBe(7);
    }
    wrapper.unmount();
  });

  it.each([true, false])('allows a provisional expensive replacement only in request mode (%s)', async (requestMode) => {
    const replacement = createSelectionPlayer({ player_id: 99, web_name: 'Upgrade', cost: 7 });
    playerStore.players = [replacement];
    const fullBudgetTeam = createMockDraftedTeam({
      allowed_transfers: true,
      players: [
        firstOutgoing,
        createMockDraftedPlayerWithWeeklyStats({ drafted_player_id: 15, data: createMockPlayer({ player_id: 15, cost: 80 }) }),
      ],
    });
    const wrapper = await mountSuspended(DraftedPlayerEditDialog, {
      props: {
        visible: true,
        draftedPlayer: firstOutgoing,
        team: fullBudgetTeam,
        requestMode,
        editable: !requestMode,
      },
      global: { stubs: replacementEditorStubs },
    });
    await wrapper.get('[data-testid="replacement"]').trigger('click');
    const submitButton = wrapper.get('button[type="submit"]');

    expect(submitButton.attributes('disabled') === undefined).toBe(requestMode);
    if (requestMode) {
      expect(wrapper.text()).toContain('The complete request must stay within £85m');
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('requestTransfer')).toEqual([[expect.objectContaining(replacement)]]);
    }
    expect(applyTransfer).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});
