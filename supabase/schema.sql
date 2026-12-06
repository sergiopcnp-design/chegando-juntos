-- =====================================================================
-- Diário da Gestão - Busca Ativa Escolar
-- Banco de dados (Supabase / PostgreSQL)
--
-- Como usar: no painel do Supabase, abra "SQL Editor", cole este arquivo
-- inteiro, troque o e-mail na seção 9 pelo seu e clique em "Run".
-- Pode ser executado de novo sem apagar dados.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. Escolas
-- ---------------------------------------------------------------------
create table if not exists public.escolas (
  id               uuid primary key default gen_random_uuid(),
  nome             text not null,
  cabecalho        text,
  bairro           text,
  cep              text,
  telefone         text,
  email            text,
  diretor          text,
  conselho_padrao  text,
  logo_path        text,
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 2. Convites (lista de e-mails autorizados a criar conta)
-- ---------------------------------------------------------------------
create table if not exists public.convites (
  email       text primary key check (email = lower(email)),
  escola_id   uuid not null references public.escolas(id) on delete cascade,
  papel       text not null default 'operador' check (papel in ('admin', 'operador')),
  nome        text,
  criado_em   timestamptz not null default now(),
  criado_por  uuid references auth.users(id) on delete set null
);

-- ---------------------------------------------------------------------
-- 3. Perfis (quem pode usar o app e em qual escola)
-- ---------------------------------------------------------------------
create table if not exists public.perfis (
  id         uuid primary key references auth.users(id) on delete cascade,
  escola_id  uuid not null references public.escolas(id) on delete cascade,
  email      text not null,
  nome       text,
  papel      text not null default 'operador' check (papel in ('admin', 'operador')),
  ativo      boolean not null default true,
  criado_em  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 4. Estudantes
-- ---------------------------------------------------------------------
create table if not exists public.estudantes (
  id               uuid primary key default gen_random_uuid(),
  escola_id        uuid not null references public.escolas(id) on delete cascade,
  ra               text not null,
  dig_ra           text,
  nome             text not null,
  serie            text,
  responsavel      text,
  telefone         text,
  data_nascimento  date,
  pai              text,
  mae              text,
  endereco         text,
  bairro           text,
  cep              text,
  ativo            boolean not null default true,
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now(),
  unique (escola_id, ra)
);
create index if not exists estudantes_nome_idx on public.estudantes (escola_id, nome);

-- ---------------------------------------------------------------------
-- 5. Ocorrências (registro diário) - usada na etapa 3
-- ---------------------------------------------------------------------
create table if not exists public.ocorrencias (
  id             uuid primary key default gen_random_uuid(),
  escola_id      uuid not null references public.escolas(id) on delete cascade,
  estudante_id   uuid not null references public.estudantes(id) on delete cascade,
  tipo           text not null check (tipo in (
                   'Entrada Atrasada', 'Saída Antecipada', 'Contato Inicial',
                   '1ª Notificação', '2ª Notificação')),
  observacao     text,
  ocorrido_em    timestamptz not null default now(),
  registrado_por uuid references auth.users(id) on delete set null,
  criado_em      timestamptz not null default now()
);
create index if not exists ocorrencias_estudante_idx on public.ocorrencias (estudante_id, ocorrido_em desc);
create index if not exists ocorrencias_escola_idx on public.ocorrencias (escola_id, ocorrido_em desc);

-- ---------------------------------------------------------------------
-- 6. Ofícios ao Conselho Tutelar - usada na etapa 4
-- ---------------------------------------------------------------------
create table if not exists public.oficios (
  id            uuid primary key default gen_random_uuid(),
  escola_id     uuid not null references public.escolas(id) on delete cascade,
  estudante_id  uuid not null references public.estudantes(id) on delete cascade,
  ano           int  not null,
  numero        int  not null,
  conselho      text,
  dados         jsonb not null default '{}'::jsonb,  -- faltas, providências, diagnóstico etc.
  emitido_por   uuid references auth.users(id) on delete set null,
  emitido_em    timestamptz not null default now(),
  unique (escola_id, ano, numero)
);

create table if not exists public.oficio_sequencia (
  escola_id  uuid not null references public.escolas(id) on delete cascade,
  ano        int  not null,
  ultimo     int  not null default 0,
  primary key (escola_id, ano)
);

-- ---------------------------------------------------------------------
-- 7. Funções auxiliares
-- ---------------------------------------------------------------------

-- Escola do usuário logado (null se não autorizado ou inativo)
create or replace function public.minha_escola()
returns uuid language sql stable security definer set search_path = public as $$
  select escola_id from public.perfis where id = auth.uid() and ativo
$$;

create or replace function public.sou_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select papel = 'admin' from public.perfis where id = auth.uid() and ativo), false)
$$;

-- Bloqueia criação de conta para e-mails que não foram convidados
create or replace function public.verificar_convite()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.convites where email = lower(new.email)) then
    raise exception 'Este e-mail não foi autorizado. Peça um convite ao administrador.';
  end if;
  return new;
end $$;

-- Cria o perfil assim que a conta convidada é criada
create or replace function public.criar_perfil()
returns trigger language plpgsql security definer set search_path = public as $$
declare c public.convites;
begin
  select * into c from public.convites where email = lower(new.email);
  if found then
    insert into public.perfis (id, escola_id, email, nome, papel)
    values (new.id, c.escola_id, lower(new.email), c.nome, c.papel)
    on conflict (id) do nothing;
  end if;
  return new;
end $$;

drop trigger if exists antes_criar_usuario on auth.users;
create trigger antes_criar_usuario before insert on auth.users
  for each row execute function public.verificar_convite();

drop trigger if exists depois_criar_usuario on auth.users;
create trigger depois_criar_usuario after insert on auth.users
  for each row execute function public.criar_perfil();

-- Atualiza "atualizado_em"
create or replace function public.tocar_atualizado_em()
returns trigger language plpgsql as $$
begin new.atualizado_em = now(); return new; end $$;

drop trigger if exists estudantes_atualizado on public.estudantes;
create trigger estudantes_atualizado before update on public.estudantes
  for each row execute function public.tocar_atualizado_em();
drop trigger if exists escolas_atualizado on public.escolas;
create trigger escolas_atualizado before update on public.escolas
  for each row execute function public.tocar_atualizado_em();

-- Próximo número de ofício (sem repetição, mesmo com dois aparelhos ao mesmo tempo)
create or replace function public.proximo_numero_oficio(p_ano int default extract(year from now())::int)
returns int language plpgsql security definer set search_path = public as $$
declare v_escola uuid := public.minha_escola(); v_num int;
begin
  if v_escola is null then raise exception 'Acesso negado'; end if;
  insert into public.oficio_sequencia (escola_id, ano, ultimo) values (v_escola, p_ano, 1)
  on conflict (escola_id, ano) do update set ultimo = oficio_sequencia.ultimo + 1
  returning ultimo into v_num;
  return v_num;
end $$;

-- ---------------------------------------------------------------------
-- 8. Regras de acesso (Row Level Security)
--    Cada pessoa só enxerga e altera os dados da própria escola.
-- ---------------------------------------------------------------------
alter table public.escolas          enable row level security;
alter table public.convites         enable row level security;
alter table public.perfis           enable row level security;
alter table public.estudantes       enable row level security;
alter table public.ocorrencias      enable row level security;
alter table public.oficios          enable row level security;
alter table public.oficio_sequencia enable row level security;

drop policy if exists escolas_ler on public.escolas;
create policy escolas_ler on public.escolas for select to authenticated
  using (id = public.minha_escola());
drop policy if exists escolas_editar on public.escolas;
create policy escolas_editar on public.escolas for update to authenticated
  using (id = public.minha_escola() and public.sou_admin())
  with check (id = public.minha_escola());

drop policy if exists convites_admin on public.convites;
create policy convites_admin on public.convites for all to authenticated
  using (escola_id = public.minha_escola() and public.sou_admin())
  with check (escola_id = public.minha_escola() and public.sou_admin());

drop policy if exists perfis_ler on public.perfis;
create policy perfis_ler on public.perfis for select to authenticated
  using (id = auth.uid() or (escola_id = public.minha_escola() and public.sou_admin()));
drop policy if exists perfis_admin on public.perfis;
create policy perfis_admin on public.perfis for update to authenticated
  using (escola_id = public.minha_escola() and public.sou_admin() and id <> auth.uid())
  with check (escola_id = public.minha_escola());

drop policy if exists estudantes_ler on public.estudantes;
create policy estudantes_ler on public.estudantes for select to authenticated
  using (escola_id = public.minha_escola());
drop policy if exists estudantes_inserir on public.estudantes;
create policy estudantes_inserir on public.estudantes for insert to authenticated
  with check (escola_id = public.minha_escola());
drop policy if exists estudantes_editar on public.estudantes;
create policy estudantes_editar on public.estudantes for update to authenticated
  using (escola_id = public.minha_escola())
  with check (escola_id = public.minha_escola());

drop policy if exists estudantes_apagar on public.estudantes;
create policy estudantes_apagar on public.estudantes for delete to authenticated
  using (escola_id = public.minha_escola() and public.sou_admin());

drop policy if exists ocorrencias_ler on public.ocorrencias;
create policy ocorrencias_ler on public.ocorrencias for select to authenticated
  using (escola_id = public.minha_escola());
drop policy if exists ocorrencias_inserir on public.ocorrencias;
create policy ocorrencias_inserir on public.ocorrencias for insert to authenticated
  with check (escola_id = public.minha_escola() and registrado_por = auth.uid());
drop policy if exists ocorrencias_apagar on public.ocorrencias;
create policy ocorrencias_apagar on public.ocorrencias for delete to authenticated
  using (escola_id = public.minha_escola() and public.sou_admin());

drop policy if exists oficios_ler on public.oficios;
create policy oficios_ler on public.oficios for select to authenticated
  using (escola_id = public.minha_escola());
drop policy if exists oficios_inserir on public.oficios;
create policy oficios_inserir on public.oficios for insert to authenticated
  with check (escola_id = public.minha_escola() and emitido_por = auth.uid());
drop policy if exists oficios_apagar on public.oficios;
create policy oficios_apagar on public.oficios for delete to authenticated
  using (escola_id = public.minha_escola() and public.sou_admin());
-- oficio_sequencia: sem políticas = só a função proximo_numero_oficio mexe nela.

-- ---------------------------------------------------------------------
-- 8b. Permissões para usuários logados (as regras acima limitam o que cada um vê)
-- ---------------------------------------------------------------------
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.escolas, public.convites, public.perfis, public.estudantes,
  public.ocorrencias, public.oficios
  to authenticated;
grant execute on function public.minha_escola(), public.sou_admin(),
  public.proximo_numero_oficio(int) to authenticated;

-- ---------------------------------------------------------------------
-- 9. Armazenamento do brasão/logo da escola
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('logos', 'logos', false)
on conflict (id) do nothing;

drop policy if exists logos_ler on storage.objects;
create policy logos_ler on storage.objects for select to authenticated
  using (bucket_id = 'logos' and (storage.foldername(name))[1] = public.minha_escola()::text);
drop policy if exists logos_gravar on storage.objects;
create policy logos_gravar on storage.objects for insert to authenticated
  with check (bucket_id = 'logos' and public.sou_admin()
              and (storage.foldername(name))[1] = public.minha_escola()::text);
drop policy if exists logos_trocar on storage.objects;
create policy logos_trocar on storage.objects for update to authenticated
  using (bucket_id = 'logos' and public.sou_admin()
         and (storage.foldername(name))[1] = public.minha_escola()::text);

-- ---------------------------------------------------------------------
-- 10. Configuração inicial: a escola e o primeiro administrador
--     TROQUE o e-mail abaixo pelo seu antes de executar.
-- ---------------------------------------------------------------------
do $$
declare v_escola uuid;
begin
  select id into v_escola from public.escolas order by criado_em limit 1;
  if v_escola is null then
    insert into public.escolas (nome, conselho_padrao)
    values ('Escola Alexandre', 'Conselho Tutelar de Itapecerica da Serra - Centro')
    returning id into v_escola;
  end if;

  insert into public.convites (email, escola_id, papel, nome)
  values (lower('SEU_EMAIL_AQUI@exemplo.com'), v_escola, 'admin', 'Administrador')
  on conflict (email) do update set papel = 'admin';
end $$;

-- =====================================================================
-- (Incluído depois) Perfil de professor e ocorrências de sala de aula
-- =====================================================================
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

-- =====================================================================
-- (Incluído depois) Perfil de gestor e encaminhamentos
-- =====================================================================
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

-- =====================================================================
-- (Incluído depois) Meu perfil: nome completo e disciplinas
-- =====================================================================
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

-- =====================================================================
-- Migração: virada do ano letivo (migracao-virada-ano.sql)
-- =====================================================================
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

-- =====================================================================
-- Migração: relatório do aluno para professor (migracao-relatorio-aluno.sql)
-- =====================================================================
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
