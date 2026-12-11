-- Piste: database-opzet. Eén keer plakken in Supabase → SQL Editor → Run.
-- Veilig om opnieuw te draaien.

-- ---------- profielen ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null default 'Skiër',
  emoji text default '⛷️',
  color text default '#c6ff3d',
  friend_code text unique not null default upper(substr(md5(random()::text), 1, 6)),
  created_at timestamptz not null default now()
);

-- ---------- vriendschappen (altijd in beide richtingen opgeslagen) ----------
create table if not exists public.friendships (
  user_id uuid not null references public.profiles (id) on delete cascade,
  friend_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id)
);

-- ---------- skidagen ----------
create table if not exists public.sessions (
  id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  started_at timestamptz not null,
  ended_at timestamptz,
  area text,
  stats jsonb,
  runs jsonb,
  track jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists sessions_user_started on public.sessions (user_id, started_at desc);

-- ---------- live locatie ----------
create table if not exists public.live (
  user_id uuid primary key references public.profiles (id) on delete cascade default auth.uid(),
  lat double precision not null,
  lng double precision not null,
  speed real,
  state text,
  label text,
  updated_at timestamptz not null default now()
);

-- ---------- hulpfuncties ----------
create or replace function public.is_friend(other uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from friendships where user_id = auth.uid() and friend_id = other);
$$;

create or replace function public.add_friend(code text)
returns public.profiles language plpgsql security definer set search_path = public as $$
declare f profiles;
begin
  if auth.uid() is null then raise exception 'Niet ingelogd'; end if;
  select * into f from profiles where friend_code = upper(trim(code));
  if f.id is null then raise exception 'Geen skiër gevonden met code %', code; end if;
  if f.id = auth.uid() then raise exception 'Dit is je eigen code'; end if;
  insert into friendships (user_id, friend_id) values (auth.uid(), f.id), (f.id, auth.uid()) on conflict do nothing;
  return f;
end $$;

create or replace function public.remove_friend(other uuid)
returns void language sql security definer set search_path = public as $$
  delete from friendships where (user_id = auth.uid() and friend_id = other) or (user_id = other and friend_id = auth.uid());
$$;

grant execute on function public.is_friend(uuid) to authenticated;
grant execute on function public.add_friend(text) to authenticated;
grant execute on function public.remove_friend(uuid) to authenticated;

-- ---------- beveiliging (Row Level Security) ----------
alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.sessions enable row level security;
alter table public.live enable row level security;

drop policy if exists "profiel zien" on public.profiles;
drop policy if exists "profiel maken" on public.profiles;
drop policy if exists "profiel wijzigen" on public.profiles;
create policy "profiel zien" on public.profiles for select to authenticated using (id = auth.uid() or public.is_friend(id));
create policy "profiel maken" on public.profiles for insert to authenticated with check (id = auth.uid());
create policy "profiel wijzigen" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "vrienden zien" on public.friendships;
create policy "vrienden zien" on public.friendships for select to authenticated using (user_id = auth.uid());

drop policy if exists "dagen zien" on public.sessions;
drop policy if exists "dagen maken" on public.sessions;
drop policy if exists "dagen wijzigen" on public.sessions;
drop policy if exists "dagen wissen" on public.sessions;
create policy "dagen zien" on public.sessions for select to authenticated using (user_id = auth.uid() or public.is_friend(user_id));
create policy "dagen maken" on public.sessions for insert to authenticated with check (user_id = auth.uid());
create policy "dagen wijzigen" on public.sessions for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "dagen wissen" on public.sessions for delete to authenticated using (user_id = auth.uid());

drop policy if exists "live zien" on public.live;
drop policy if exists "live maken" on public.live;
drop policy if exists "live wijzigen" on public.live;
drop policy if exists "live wissen" on public.live;
create policy "live zien" on public.live for select to authenticated using (user_id = auth.uid() or public.is_friend(user_id));
create policy "live maken" on public.live for insert to authenticated with check (user_id = auth.uid());
create policy "live wijzigen" on public.live for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "live wissen" on public.live for delete to authenticated using (user_id = auth.uid());

-- tabellen beschikbaar maken voor ingelogde gebruikers (de regels hierboven bepalen wat ze mogen zien)
grant select, insert, update on public.profiles to authenticated;
grant select on public.friendships to authenticated;
grant select, insert, update, delete on public.sessions to authenticated;
grant select, insert, update, delete on public.live to authenticated;
