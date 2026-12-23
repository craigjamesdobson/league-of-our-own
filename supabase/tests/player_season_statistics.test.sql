begin;

create extension if not exists pgtap with schema extensions;
select plan(13);

insert into public.teams (id, name, short_name)
values
  (-920001, 'Season Totals Home', 'STH'),
  (-920002, 'Season Totals Away', 'STA');

insert into public.players (player_id, code, team, web_name, element_type)
values
  (-920001, -920001, -920001, 'Busy Striker', 4),
  (-920002, -920002, -920001, 'Quiet Defender', 2),
  (-920003, -920003, -920002, 'Unused Keeper', 1),
  (-920004, -920004, -920002, 'Tied Striker', 4);

-- 1,200 fixtures across 38 gameweeks: more rows than the API returns in one response.
insert into public.fixtures (id, game_week, home_team, away_team)
select -920000 - n, (n % 38) + 1, -920001, -920002
from generate_series(1, 1200) as n;

insert into public.player_statistics (player_id, fixture_id, goals, assists, clean_sheet, red_card, points)
select -920001, -920000 - n, 1, case when n % 2 = 0 then 1 else 0 end, false, n % 100 = 0, 3
from generate_series(1, 1200) as n;

insert into public.player_statistics (player_id, fixture_id, goals, assists, clean_sheet, red_card, points)
values
  (-920002, -920001, null, null, true, null, 2),
  (-920002, -920002, 1, null, true, true, -1);

select is(
  (select count(*)::integer from public.player_season_statistics where player_id between -920003 and -920001),
  2,
  'returns one row per player with statistics, and none for a player without any'
);

select results_eq(
  $$
    select goals, assists, clean_sheets, red_cards, points
    from public.player_season_statistics
    where player_id = -920001
  $$,
  $$ values (1200, 600, 0, 12, 3600) $$,
  'sums every fixture row for a player, beyond the 1,000-row API cap'
);

select results_eq(
  $$
    select goals, assists, clean_sheets, red_cards, points
    from public.player_season_statistics
    where player_id = -920002
  $$,
  $$ values (1, 0, 2, 1, 1) $$,
  'treats null goals and assists as zero and counts only true clean sheets and red cards'
);

select is(
  (select points from public.player_season_statistics where player_id = -920001),
  (
    select sum(week_total)::integer
    from (
      select sum(ps.points) as week_total
      from public.player_statistics ps
      join public.fixtures f on f.id = ps.fixture_id
      where ps.player_id = -920001
      group by f.game_week
    ) as weekly
  ),
  'season points equal the sum of the per-gameweek totals used for team scoring'
);

select is(
  (
    select count(*)::integer
    from public.player_statistics ps
    where ps.player_id = -920001
  ),
  1200,
  'reading the view leaves the underlying statistics untouched'
);

select ok(
  (select 'security_invoker=true' = any (c.reloptions)
   from pg_class c
   join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'player_season_statistics'),
  'the view applies the caller''s row-level security'
);

select ok(
  has_table_privilege('anon', 'public.player_season_statistics', 'select'),
  'public visitors can read season totals'
);

select ok(
  not has_table_privilege('anon', 'public.player_season_statistics', 'insert')
  and not has_table_privilege('authenticated', 'public.player_season_statistics', 'update')
  and not has_table_privilege('authenticated', 'public.player_season_statistics', 'delete'),
  'nobody can write through the view'
);

insert into public.player_statistics (player_id, fixture_id, goals, assists, clean_sheet, red_card, points)
select -920004, -920000 - n, 1, 0, false, false, 3
from generate_series(1, 1200) as n;

select results_eq(
  $$
    select player_id, points
    from public.get_top_players_by_position()
    where position = 4 and player_id between -920004 and -920001
  $$,
  $$ values (-920001, 3600), (-920004, 3600) $$,
  'returns every forward tied on the highest season points total'
);

select is(
  (select count(*)::integer from public.get_top_players_by_position() where player_id = -920003),
  0,
  'leaves out players with no recorded statistics'
);

select is(
  (
    select count(*)::integer
    from public.get_top_players_by_position() as top
    where top.points < (
      select max(pss.points)
      from public.player_season_statistics pss
      join public.players_view pv on pv.player_id = pss.player_id
      where pv.position = top.position
    )
  ),
  0,
  'every returned player has the highest total in their position'
);

select ok(
  has_function_privilege('anon', 'public.get_top_players_by_position()', 'execute'),
  'public visitors can load the top players'
);

set local role anon;

select results_eq(
  $$
    select goals, points
    from public.player_season_statistics
    where player_id = -920001
  $$,
  $$ values (1200, 3600) $$,
  'public visitors see the same totals'
);

reset role;

select * from finish();
rollback;
