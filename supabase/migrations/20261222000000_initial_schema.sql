create table public.couples (
  id uuid primary key default gen_random_uuid(),
  invite_code text not null unique check (invite_code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  created_at timestamptz not null default now()
);

create table public.couple_members (
  couple_id uuid not null references public.couples(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (couple_id, user_id),
  unique (user_id)
);

create table public.pings (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  receiver_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (sender_id <> receiver_id)
);

create index pings_couple_created_at_idx on public.pings (couple_id, created_at desc);

create table public.push_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  expo_push_token text not null unique,
  updated_at timestamptz not null default now()
);

alter table public.couples enable row level security;
alter table public.couple_members enable row level security;
alter table public.pings enable row level security;
alter table public.push_tokens enable row level security;

create function public.is_couple_member(p_couple_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.couple_members
    where couple_id = p_couple_id
      and user_id = auth.uid()
  );
$$;

revoke all on function public.is_couple_member(uuid) from public;
grant execute on function public.is_couple_member(uuid) to authenticated;

create policy "Couple members can read their couple"
  on public.couples for select to authenticated
  using ((select public.is_couple_member(id)));

create policy "Members can read their own membership"
  on public.couple_members for select to authenticated
  using ((select public.is_couple_member(couple_id)));

create policy "Couple members can read their pings"
  on public.pings for select to authenticated
  using ((select public.is_couple_member(couple_id)));

create policy "A member can send a ping to their partner"
  on public.pings for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and exists (
      select 1 from public.couple_members sender
      join public.couple_members receiver
        on receiver.couple_id = sender.couple_id
      where sender.couple_id = pings.couple_id
        and sender.user_id = pings.sender_id
        and receiver.user_id = pings.receiver_id
        and receiver.user_id <> sender.user_id
    )
  );

create policy "Users can manage their own push token"
  on public.push_tokens for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create function public.create_couple(p_invite_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_couple_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_invite_code !~ '^[A-HJ-NP-Z2-9]{8}$' then
    raise exception 'Invalid invite code';
  end if;

  insert into public.couples (invite_code)
  values (p_invite_code)
  returning id into new_couple_id;

  insert into public.couple_members (couple_id, user_id)
  values (new_couple_id, auth.uid());

  return new_couple_id;
end;
$$;

create function public.join_couple(p_invite_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_couple_id uuid;
  member_count integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_invite_code !~ '^[A-HJ-NP-Z2-9]{8}$' then
    raise exception 'Invalid invite code';
  end if;

  select id into target_couple_id
  from public.couples
  where invite_code = p_invite_code
  for update;

  if target_couple_id is null then
    raise exception 'Invite code not found';
  end if;

  select count(*) into member_count
  from public.couple_members
  where couple_id = target_couple_id;

  if member_count >= 2 then
    raise exception 'This pair is already full';
  end if;

  insert into public.couple_members (couple_id, user_id)
  values (target_couple_id, auth.uid());

  return target_couple_id;
end;
$$;

revoke all on function public.create_couple(text) from public;
revoke all on function public.join_couple(text) from public;
grant execute on function public.create_couple(text) to authenticated;
grant execute on function public.join_couple(text) to authenticated;

grant select on public.couples, public.couple_members, public.pings to authenticated;
grant insert on public.pings to authenticated;
grant select, insert, update, delete on public.push_tokens to authenticated;

alter publication supabase_realtime add table public.pings, public.couple_members;
