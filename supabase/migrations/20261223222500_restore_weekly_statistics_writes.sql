-- Saving a gameweek replaces that week's rows in weekly_statistics. The policy
-- that allowed it was dropped in 20260728121000_gate_public_league_data.sql,
-- which only put read access back, so databases built from these migrations
-- refuse the save. Production already has this policy, added outside the
-- migrations, so it is replaced under the same name to bring them into line.
-- Authenticated users are the application's administrators.

drop policy if exists "authenticated_full_access_weekly_statistics" on public.weekly_statistics;

create policy "authenticated_full_access_weekly_statistics"
on public.weekly_statistics
for all
to authenticated
using (true)
with check (true);
