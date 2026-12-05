-- =====================================================================
-- Perfil de GESTOR (diretor/vice) e encaminhamento das ocorrências de sala de aula
-- Rode no SQL Editor do Supabase (pode rodar de novo sem problema).
-- Precisa que o perfil-professor.sql já tenha sido executado.
-- =====================================================================

-- 1. Novo papel "gestor"
alter table public.perfis   drop constraint if exists perfis_papel_check;
alter table public.perfis   add  constraint perfis_papel_check   check (papel in ('admin', 'gestor', 'operador', 'professor'));
alter table public.convites drop constraint if exists convites_papel_check;
alter table public.convites add  constraint convites_papel_check check (papel in ('admin', 'gestor', 'operador', 'professor'));

create or replace function public.sou_gestor()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select papel in ('gestor', 'admin') from public.perfis where id = auth.uid() and ativo), false)
$$;
grant execute on function public.sou_gestor() to authenticated;

-- 2. Encaminhamento da ocorrência
alter table public.ocorrencias add column if not exists encaminhado_em  timestamptz;
alter table public.ocorrencias add column if not exists encaminhado_por uuid references auth.users(id) on delete set null;
alter table public.ocorrencias add column if not exists encaminhamento  text;
create index if not exists ocorrencias_pendentes_idx on public.ocorrencias (escola_id, ocorrido_em) where encaminhado_em is null;

-- Só gestor/admin marca o encaminhamento
drop policy if exists ocorrencias_encaminhar on public.ocorrencias;
create policy ocorrencias_encaminhar on public.ocorrencias for update to authenticated
  using (escola_id = public.minha_escola() and public.sou_gestor())
  with check (escola_id = public.minha_escola());

-- 3. Professor passa a ver se o registro dele já foi encaminhado
drop function if exists public.minhas_ocorrencias(int);
create function public.minhas_ocorrencias(limite int default 100)
returns table (id uuid, tipo text, observacao text, disciplina text, ocorrido_em timestamptz,
               estudante_id uuid, nome text, serie text, encaminhado_em timestamptz, encaminhamento text)
language sql stable security definer set search_path = public as $$
  select o.id, o.tipo, o.observacao, o.disciplina, o.ocorrido_em, o.estudante_id, e.nome, e.serie,
         o.encaminhado_em, o.encaminhamento
  from public.ocorrencias o join public.estudantes e on e.id = o.estudante_id
  where o.registrado_por = auth.uid() and o.escola_id = public.minha_escola()
  order by o.ocorrido_em desc
  limit least(limite, 500)
$$;
grant execute on function public.minhas_ocorrencias(int) to authenticated;
