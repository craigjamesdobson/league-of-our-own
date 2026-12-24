begin;

create extension if not exists pgtap with schema extensions;
select plan(6);

-- Isolated rows and all mutations roll back.
insert into public.drafted_teams (
  drafted_team_id, active_season, team_name, team_owner, team_email, total_team_value, allowed_transfers
)
values (-930001, '26-27', 'Weekly Access FC', 'Weekly Access', 'weekly-access@example.test', 85, false);

insert into public.weekly_statistics (team, week, points)
values (-930001, 37, 10), (-930001, 38, 20);

set local role authenticated;

select lives_ok(
  $$delete from public.weekly_statistics where team = -930001 and week = 38$$,
  'an administrator can clear a gameweek'
);

select is_empty(
  $$select points from public.weekly_statistics where team = -930001 and week = 38$$,
  'the cleared gameweek has no rows left'
);

select lives_ok(
  $$insert into public.weekly_statistics (team, week, points) values (-930001, 38, 25)$$,
  'an administrator can save a gameweek'
);

select results_eq(
  $$select week, points from public.weekly_statistics where team = -930001 order by week$$,
  $$values (37, 10), (38, 25)$$,
  'only the saved gameweek changes'
);

reset role;
set local role anon;

select throws_ok(
  $$insert into public.weekly_statistics (team, week, points) values (-930001, 38, 99)$$,
  '42501', null, 'a signed-out visitor cannot save a gameweek'
);

delete from public.weekly_statistics where team = -930001;
reset role;

select results_eq(
  $$select week, points from public.weekly_statistics where team = -930001 order by week$$,
  $$values (37, 10), (38, 25)$$,
  'a signed-out visitor cannot clear a gameweek'
);

select * from finish();
rollback;
