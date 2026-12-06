-- Virada do ano letivo: guarda a turma antiga de cada aluno e passa todos para a turma nova de uma vez.
-- Rodar no SQL Editor do Supabase (depois do meu-perfil.sql).

create table if not exists public.turmas_historico (
  id           uuid primary key default gen_random_uuid(),
  escola_id    uuid not null references public.escolas(id) on delete cascade,
  estudante_id uuid not null references public.estudantes(id) on delete cascade,
  ano          int  not null,
  serie        text not null,
  criado_em    timestamptz not null default now(),
  unique (estudante_id, ano)
);
alter table public.turmas_historico enable row level security;
drop policy if exists turmas_historico_ler on public.turmas_historico;
create policy turmas_historico_ler on public.turmas_historico for select to authenticated
  using (escola_id = public.minha_escola() and not public.sou_professor());
grant select on public.turmas_historico to authenticated;

-- p_mapa: {"6°A": "7°A", "9°A": null, ...}  (null ou "" = inativar: formou / saiu da escola)
-- Turmas que não estão no mapa ficam como estão.
create or replace function public.virar_ano(p_ano int, p_mapa jsonb)
returns table (promovidos int, inativados int)
language plpgsql security definer set search_path = public as $$
declare
  v_escola uuid := public.minha_escola();
  v_prom int := 0;
  v_inat int := 0;
begin
  if not public.sou_admin() then raise exception 'Só o administrador pode fazer a virada do ano.'; end if;
  if p_ano is null or p_ano < 2000 or p_ano > 2100 then raise exception 'Ano inválido.'; end if;
  if jsonb_typeof(p_mapa) <> 'object' then raise exception 'Mapa de turmas inválido.'; end if;
  if exists (select 1 from public.turmas_historico where escola_id = v_escola and ano = p_ano) then
    raise exception 'A virada de % já foi feita.', p_ano;
  end if;

  -- 1) guarda a turma atual como histórico do ano que terminou
  insert into public.turmas_historico (escola_id, estudante_id, ano, serie)
  select e.escola_id, e.id, p_ano, e.serie
  from public.estudantes e
  where e.escola_id = v_escola and e.ativo and e.serie is not null and p_mapa ? e.serie
  on conflict (estudante_id, ano) do nothing;

  -- 2) inativa quem formou / saiu
  update public.estudantes e set ativo = false, atualizado_em = now()
  where e.escola_id = v_escola and e.ativo and p_mapa ? e.serie
    and coalesce(trim(p_mapa ->> e.serie), '') = '';
  get diagnostics v_inat = row_count;

  -- 3) passa os demais para a turma nova
  update public.estudantes e set serie = trim(p_mapa ->> e.serie), atualizado_em = now()
  where e.escola_id = v_escola and e.ativo and p_mapa ? e.serie
    and coalesce(trim(p_mapa ->> e.serie), '') <> '';
  get diagnostics v_prom = row_count;

  return query select v_prom, v_inat;
end $$;
revoke all on function public.virar_ano(int, jsonb) from public;
grant execute on function public.virar_ano(int, jsonb) to authenticated;
