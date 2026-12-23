-- One row per player with their totals across every recorded fixture.
-- player_statistics only ever holds the active season (it is cleared when a
-- season is archived), so these are season totals. Summing in the database
-- keeps the API response to one row per player instead of one row per
-- player per fixture, which outgrew the API's 1,000-row response cap.
create view public.player_season_statistics
with (security_invoker = true)
as
select
  ps.player_id,
  coalesce(sum(ps.goals), 0)::integer as goals,
  coalesce(sum(ps.assists), 0)::integer as assists,
  (count(*) filter (where ps.clean_sheet))::integer as clean_sheets,
  (count(*) filter (where ps.red_card))::integer as red_cards,
  coalesce(sum(ps.points), 0)::integer as points
from public.player_statistics ps
group by ps.player_id;

comment on view public.player_season_statistics is
  'Active-season totals per player, summed from player_statistics.';

revoke all on public.player_season_statistics from public, anon, authenticated, service_role;
grant select on public.player_season_statistics to anon, authenticated, service_role;

-- The highest season points total in each position, with every player tied on
-- it. Ranking in the database keeps the response to a handful of rows.
create function public.get_top_players_by_position()
returns table (
  "position" integer,
  player_id integer,
  web_name text,
  image text,
  points integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  select ranked.position, ranked.player_id, ranked.web_name, ranked.image, ranked.points
  from (
    select
      pv.position,
      pv.player_id,
      pv.web_name,
      pv.image,
      pss.points,
      rank() over (partition by pv.position order by pss.points desc) as position_rank
    from public.player_season_statistics pss
    join public.players_view pv on pv.player_id = pss.player_id
    where pv.position is not null
  ) as ranked
  where ranked.position_rank = 1
  order by ranked.position, ranked.web_name, ranked.player_id;
$$;

comment on function public.get_top_players_by_position() is
  'Players with the highest active-season points total in each position, including ties.';

revoke all on function public.get_top_players_by_position() from public;
grant execute on function public.get_top_players_by_position() to anon, authenticated, service_role;
