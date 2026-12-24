-- Posters da tela de login do Parallello (carrossel do lado direito).
-- Os mesmos para todos os clientes: só o super administrador (master) altera; qualquer um lê,
-- inclusive antes de entrar (a tela de login ainda não tem usuário).
-- A imagem vai junto, como data URL (o Parallello já reduz para no máximo ~1600 px antes de salvar).

create table if not exists public.vitrine_login (
  id bigserial primary key,
  ordem int not null default 0,
  titulo text not null default '',
  texto text not null default '',
  imagem text null check (imagem is null or length(imagem) <= 3000000),
  icones text[] not null default '{}',
  ativo boolean not null default true,
  atualizado_em timestamptz not null default now()
);

alter table public.vitrine_login enable row level security;

drop policy if exists "vitrine: todos leem" on public.vitrine_login;
create policy "vitrine: todos leem" on public.vitrine_login
  for select to anon, authenticated using (true);

drop policy if exists "vitrine: super altera" on public.vitrine_login;
create policy "vitrine: super altera" on public.vitrine_login
  for all to authenticated using (public.eh_super()) with check (public.eh_super());

grant select on public.vitrine_login to anon, authenticated;
grant insert, update, delete on public.vitrine_login to authenticated;
grant usage, select on sequence public.vitrine_login_id_seq to authenticated;
