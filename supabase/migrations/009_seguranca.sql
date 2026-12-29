-- 009 — Segurança (avisos do Security Advisor do Supabase)
-- Rode no SQL Editor do Supabase. Pode rodar mais de uma vez.
--
-- O que faz:
--  1. Visitante sem login (anon) não executa nenhuma função do banco e só lê os posters da tela de login.
--  2. Funções de gatilho (rodam sozinhas ao gravar) não podem ser chamadas pela API por ninguém.
--  3. Funções internas, usadas só dentro de outras funções, também saem da API.
--  4. Regras de acesso (RLS) sem "to authenticated" passam a valer só para quem fez login.
-- O que continua: as funções que o Parallello chama (resumo_empresas, registrar_evento, definir_modulos...)
-- e as que as regras de acesso usam (eh_super, eh_admin, minha_empresa...). Todas conferem a permissão
-- por dentro; o aviso "Signed-In Users Can Execute" delas é esperado.

begin;

-- 0. tentativas erradas da senha master (usada só pela Edge Function login-master, com a chave de serviço)
create table if not exists public.master_tentativas (
  id bigserial primary key,
  ip text not null,
  quando timestamptz not null default now()
);
create index if not exists master_tentativas_quando on public.master_tentativas (quando);
alter table public.master_tentativas enable row level security; -- sem regras: ninguém lê nem grava pela API
revoke all on public.master_tentativas from anon, authenticated;

-- 1. anon: nenhuma função, nenhuma tabela (só a vitrine da tela de login)
revoke execute on all functions in schema public from anon;
revoke execute on all functions in schema public from public;
alter default privileges in schema public revoke execute on functions from anon, public;

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
do $$ begin
  if to_regclass('public.vitrine_login') is not null then
    grant select on public.vitrine_login to anon;
  end if;
end $$;

-- 2 e 3. gatilhos e funções internas: ninguém chama pela API
do $$
declare f text;
begin
  foreach f in array array[
    'public.auditar()', 'public.carimbar_conexao()', 'public.criar_perfil()',
    'public.preparar_evento()', 'public.preparar_prevenda()',
    'public.licenca_bloqueada(uuid)',         -- usada dentro de usuario_liberado / eh_admin
    'public.modulos_permitidos(uuid)',        -- usada dentro de pode_cobranca
    'public.limpar_historico_antigo()'
  ] loop
    if to_regprocedure(f) is not null then
      execute format('revoke execute on function %s from public, anon, authenticated', f);
    end if;
  end loop;
end $$;

-- funções que o Parallello e as regras de acesso usam: só para quem fez login
do $$
declare f text;
begin
  foreach f in array array[
    'public.eh_super()', 'public.eh_admin()', 'public.eh_ativo()', 'public.minha_empresa()',
    'public.usuario_liberado()', 'public.pode_cobranca(uuid)', 'public.hoje_cobranca()', 'public.estacao_atual()',
    'public.resumo_empresas()', 'public.minha_licenca(uuid)',
    'public.registrar_pagamento(uuid, date, numeric, text, text)', 'public.estornar_pagamento(bigint)',
    'public.registrar_evento(text, text, text, jsonb, text, timestamp with time zone, uuid)',
    'public.definir_modulos(uuid, text[])', 'public.definir_modulos_empresa(uuid, text[])',
    'public.definir_meus_modulos(text[])', 'public.cob_marcar_pagos(uuid, text[])'
  ] loop
    if to_regprocedure(f) is not null then
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;
end $$;

-- 4. regras de acesso sem papel definido (valiam também para anon): só para quem fez login
do $$
declare p record;
begin
  for p in
    select schemaname, tablename, policyname from pg_policies
    where schemaname = 'public' and roles = '{public}'
  loop
    execute format('alter policy %I on %I.%I to authenticated', p.policyname, p.schemaname, p.tablename);
  end loop;
end $$;

commit;
