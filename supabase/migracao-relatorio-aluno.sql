-- Relatório do aluno para o professor: todas as ocorrências DE SALA DE AULA do aluno,
-- de qualquer professor (sem atrasos, faltas, ofícios ou dados de contato).
-- Rodar no SQL Editor do Supabase (pode rodar de novo sem problema).
create or replace function public.ocorrencias_sala_do_aluno(p_estudante uuid)
returns table (tipo text, observacao text, disciplina text, ocorrido_em timestamptz,
               autor text, encaminhamento text)
language sql stable security definer set search_path = public as $$
  select o.tipo, o.observacao, o.disciplina, o.ocorrido_em,
         coalesce(p.nome, 'Sem nome'), o.encaminhamento
  from public.ocorrencias o
  left join public.perfis p on p.id = o.registrado_por
  where o.estudante_id = p_estudante
    and o.escola_id = public.minha_escola()
    and o.tipo = any (public.tipos_sala_de_aula())
  order by o.ocorrido_em
$$;
revoke all on function public.ocorrencias_sala_do_aluno(uuid) from public;
grant execute on function public.ocorrencias_sala_do_aluno(uuid) to authenticated;
