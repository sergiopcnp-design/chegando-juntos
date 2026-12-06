-- =====================================================================
-- "Meu perfil": nome completo e disciplinas de cada pessoa
-- Rode no SQL Editor do Supabase (pode rodar de novo sem problema).
-- =====================================================================
alter table public.perfis add column if not exists disciplinas text[] not null default '{}';
alter table public.perfis add column if not exists perfil_completo boolean not null default false;

-- Cada pessoa atualiza só o próprio nome e disciplinas (não muda papel, escola nem bloqueio)
create or replace function public.atualizar_meu_perfil(p_nome text, p_disciplinas text[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if length(trim(coalesce(p_nome, ''))) < 3 then raise exception 'Informe o nome completo.'; end if;
  update public.perfis
     set nome = trim(p_nome),
         disciplinas = coalesce((select array_agg(distinct trim(d)) from unnest(p_disciplinas) d where trim(d) <> ''), '{}'),
         perfil_completo = true
   where id = auth.uid();
end $$;
grant execute on function public.atualizar_meu_perfil(text, text[]) to authenticated;
