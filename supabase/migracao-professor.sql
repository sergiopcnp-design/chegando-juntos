-- =====================================================================
-- Perfil de PROFESSOR e ocorrências de sala de aula
-- Rode no SQL Editor do Supabase (pode rodar de novo sem problema).
-- =====================================================================

-- 1. Novo papel "professor"
alter table public.perfis   drop constraint if exists perfis_papel_check;
alter table public.perfis   add  constraint perfis_papel_check   check (papel in ('admin', 'operador', 'professor'));
alter table public.convites drop constraint if exists convites_papel_check;
alter table public.convites add  constraint convites_papel_check check (papel in ('admin', 'operador', 'professor'));

-- 2. Tipos de ocorrência de sala de aula + campo da aula/disciplina
alter table public.ocorrencias add column if not exists disciplina text;
alter table public.ocorrencias drop constraint if exists ocorrencias_tipo_check;
alter table public.ocorrencias add constraint ocorrencias_tipo_check check (tipo in (
  'Entrada Atrasada', 'Saída Antecipada', 'Contato Inicial', '1ª Notificação', '2ª Notificação',
  'Indisciplina / conversa excessiva', 'Desrespeito ou agressão verbal', 'Agressão física',
  'Uso de celular', 'Sem material ou tarefa', 'Saída da sala sem autorização',
  'Dano ao patrimônio', 'Outro (sala de aula)'));

create or replace function public.tipos_sala_de_aula()
returns text[] language sql immutable as $$
  select array['Indisciplina / conversa excessiva', 'Desrespeito ou agressão verbal', 'Agressão física',
    'Uso de celular', 'Sem material ou tarefa', 'Saída da sala sem autorização',
    'Dano ao patrimônio', 'Outro (sala de aula)']
$$;

create or replace function public.sou_professor()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select papel = 'professor' from public.perfis where id = auth.uid() and ativo), false)
$$;

-- 3. Professor não lê a tabela de estudantes (contatos, endereço, filiação).
--    Ele busca alunos por esta função, que devolve só nome, RA e turma.
drop policy if exists estudantes_ler on public.estudantes;
create policy estudantes_ler on public.estudantes for select to authenticated
  using (escola_id = public.minha_escola() and not public.sou_professor());
drop policy if exists estudantes_inserir on public.estudantes;
create policy estudantes_inserir on public.estudantes for insert to authenticated
  with check (escola_id = public.minha_escola() and not public.sou_professor());
drop policy if exists estudantes_editar on public.estudantes;
create policy estudantes_editar on public.estudantes for update to authenticated
  using (escola_id = public.minha_escola() and not public.sou_professor())
  with check (escola_id = public.minha_escola());

create or replace function public.buscar_alunos(termo text)
returns table (id uuid, nome text, ra text, dig_ra text, serie text)
language sql stable security definer set search_path = public as $$
  select e.id, e.nome, e.ra, e.dig_ra, e.serie
  from public.estudantes e
  where e.escola_id = public.minha_escola() and e.ativo
    and length(trim(termo)) >= 2
    and (e.nome ilike '%' || trim(termo) || '%' or e.ra like ltrim(trim(termo), '0') || '%'
         or e.serie ilike '%' || trim(termo) || '%')
  order by e.nome
  limit 15
$$;

-- 4. Ocorrências: professor só registra tipos de sala de aula e só vê as que ele registrou
drop policy if exists ocorrencias_ler on public.ocorrencias;
create policy ocorrencias_ler on public.ocorrencias for select to authenticated
  using (escola_id = public.minha_escola() and (not public.sou_professor() or registrado_por = auth.uid()));
drop policy if exists ocorrencias_inserir on public.ocorrencias;
create policy ocorrencias_inserir on public.ocorrencias for insert to authenticated
  with check (escola_id = public.minha_escola() and registrado_por = auth.uid()
              and (not public.sou_professor() or tipo = any (public.tipos_sala_de_aula())));

-- Lista das ocorrências do próprio professor, com nome e turma do aluno
create or replace function public.minhas_ocorrencias(limite int default 100)
returns table (id uuid, tipo text, observacao text, disciplina text, ocorrido_em timestamptz,
               estudante_id uuid, nome text, serie text)
language sql stable security definer set search_path = public as $$
  select o.id, o.tipo, o.observacao, o.disciplina, o.ocorrido_em, o.estudante_id, e.nome, e.serie
  from public.ocorrencias o join public.estudantes e on e.id = o.estudante_id
  where o.registrado_por = auth.uid() and o.escola_id = public.minha_escola()
  order by o.ocorrido_em desc
  limit least(limite, 500)
$$;

-- 5. Ofícios: professor não vê
drop policy if exists oficios_ler on public.oficios;
create policy oficios_ler on public.oficios for select to authenticated
  using (escola_id = public.minha_escola() and not public.sou_professor());
drop policy if exists oficios_inserir on public.oficios;
create policy oficios_inserir on public.oficios for insert to authenticated
  with check (escola_id = public.minha_escola() and emitido_por = auth.uid() and not public.sou_professor());

grant execute on function public.sou_professor(), public.tipos_sala_de_aula(),
  public.buscar_alunos(text), public.minhas_ocorrencias(int) to authenticated;

-- 6. Nome de quem registrou cada ocorrência (para a gestão ver no histórico)
create or replace function public.nomes_usuarios()
returns table (id uuid, nome text, papel text)
language sql stable security definer set search_path = public as $$
  select p.id, coalesce(p.nome, p.email), p.papel from public.perfis p
  where p.escola_id = public.minha_escola() and not public.sou_professor()
$$;
grant execute on function public.nomes_usuarios() to authenticated;
