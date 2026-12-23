-- =====================================================================
-- TUTORIA: professores, tutor de cada estudante, acesso e avisos do tutor,
-- agenda, registros de atendimento e notificação no celular.
-- Rode no SQL Editor do Supabase (pode rodar de novo sem problema), depois das outras migrações.
-- ANTES: na última seção, troque o endereço da função pelo do seu projeto.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Professores e tutor de cada estudante
-- ---------------------------------------------------------------------
create table if not exists public.professores (
  id          uuid primary key default gen_random_uuid(),
  escola_id   uuid not null references public.escolas(id) on delete cascade,
  nome        text not null check (length(trim(nome)) >= 3),
  chave       text not null,  -- nome sem acento e em minúsculas, para não duplicar
  disciplina  text,
  criado_em   timestamptz not null default now(),
  -- Conta do tutor: quem liga é a gestão, porque o vínculo dá acesso às ocorrências dos tutorados
  perfil_id   uuid references public.perfis(id) on delete set null,
  unique (escola_id, chave)
);
create unique index if not exists professores_perfil_idx on public.professores (perfil_id);

create table if not exists public.tutorias (
  estudante_id  uuid primary key references public.estudantes(id) on delete cascade,
  professor_id  uuid not null references public.professores(id) on delete cascade,
  escola_id     uuid not null references public.escolas(id) on delete cascade,
  definido_por  uuid references auth.users(id) on delete set null,
  definido_em   timestamptz not null default now()
);
create index if not exists tutorias_professor_idx on public.tutorias (professor_id);

create or replace function public.conta_da_minha_escola(p_perfil uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis p where p.id = p_perfil and p.escola_id = public.minha_escola())
$$;
create or replace function public.sou_tutor_de(p_estudante uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.tutorias t join public.professores p on p.id = t.professor_id
    where t.estudante_id = p_estudante and p.perfil_id = auth.uid() and t.escola_id = public.minha_escola())
$$;

alter table public.professores enable row level security;
alter table public.tutorias enable row level security;

drop policy if exists professores_ler on public.professores;
create policy professores_ler on public.professores for select to authenticated
  using (escola_id = public.minha_escola() and not public.sou_professor());
drop policy if exists professores_inserir on public.professores;
create policy professores_inserir on public.professores for insert to authenticated
  with check (escola_id = public.minha_escola() and public.sou_gestor()
    and (perfil_id is null or public.conta_da_minha_escola(perfil_id)));
drop policy if exists professores_editar on public.professores;
create policy professores_editar on public.professores for update to authenticated
  using (escola_id = public.minha_escola() and public.sou_gestor())
  with check (escola_id = public.minha_escola() and public.sou_gestor()
    and (perfil_id is null or public.conta_da_minha_escola(perfil_id)));
drop policy if exists professores_apagar on public.professores;
create policy professores_apagar on public.professores for delete to authenticated
  using (escola_id = public.minha_escola() and public.sou_gestor());

drop policy if exists tutorias_ler on public.tutorias;
create policy tutorias_ler on public.tutorias for select to authenticated
  using (escola_id = public.minha_escola() and not public.sou_professor());
drop policy if exists tutorias_inserir on public.tutorias;
create policy tutorias_inserir on public.tutorias for insert to authenticated
  with check (escola_id = public.minha_escola() and public.sou_gestor() and definido_por = auth.uid()
    and exists (select 1 from public.estudantes e where e.id = estudante_id and e.escola_id = public.minha_escola())
    and exists (select 1 from public.professores p where p.id = professor_id and p.escola_id = public.minha_escola()));
drop policy if exists tutorias_editar on public.tutorias;
create policy tutorias_editar on public.tutorias for update to authenticated
  using (escola_id = public.minha_escola() and public.sou_gestor())
  with check (escola_id = public.minha_escola() and public.sou_gestor() and definido_por = auth.uid()
    and exists (select 1 from public.estudantes e where e.id = estudante_id and e.escola_id = public.minha_escola())
    and exists (select 1 from public.professores p where p.id = professor_id and p.escola_id = public.minha_escola()));
drop policy if exists tutorias_apagar on public.tutorias;
create policy tutorias_apagar on public.tutorias for delete to authenticated
  using (escola_id = public.minha_escola() and public.sou_gestor());
grant select, insert, update, delete on public.professores, public.tutorias to authenticated;

-- ---------------------------------------------------------------------
-- 2. Avisos ao tutor: um quando a ocorrência é registrada, outro quando a gestão encaminha
-- ---------------------------------------------------------------------
-- Ocorrência mandada ao tutor por alguém da equipe (diferente do encaminhamento da gestão)
alter table public.ocorrencias add column if not exists enviado_tutor_em timestamptz;
alter table public.ocorrencias add column if not exists enviado_tutor_por uuid references auth.users(id) on delete set null;

create table if not exists public.avisos_tutor (
  id             uuid primary key default gen_random_uuid(),
  perfil_id      uuid not null references public.perfis(id) on delete cascade,
  ocorrencia_id  uuid not null references public.ocorrencias(id) on delete cascade,
  momento        text not null check (momento in ('registrada', 'encaminhada', 'atencao')),
  criado_em      timestamptz not null default now(),
  lido_em        timestamptz,
  push_em        timestamptz,
  unique (perfil_id, ocorrencia_id, momento)
);
create index if not exists avisos_tutor_ocorrencia_idx on public.avisos_tutor (ocorrencia_id);
alter table public.avisos_tutor enable row level security;
-- Sem políticas: só as funções abaixo leem e gravam.
revoke all on public.avisos_tutor from anon, authenticated;
grant select, update on public.avisos_tutor to service_role;

create or replace function public.avisar_tutor()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_perfil uuid; v_momento text; v_autor uuid;
begin
  if tg_op = 'INSERT' then
    v_momento := 'registrada'; v_autor := new.registrado_por;
  elsif old.encaminhado_em is null and new.encaminhado_em is not null then
    v_momento := 'encaminhada'; v_autor := new.encaminhado_por;
  else
    return new;
  end if;
  select p.perfil_id into v_perfil
  from public.tutorias t join public.professores p on p.id = t.professor_id
  where t.estudante_id = new.estudante_id;
  -- Quem fez a ação não precisa ser avisado dela
  if v_perfil is not null and v_perfil is distinct from v_autor then
    insert into public.avisos_tutor (perfil_id, ocorrencia_id, momento)
    values (v_perfil, new.id, v_momento) on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists ocorrencias_avisar_tutor on public.ocorrencias;
create trigger ocorrencias_avisar_tutor after insert or update of encaminhado_em on public.ocorrencias
  for each row execute function public.avisar_tutor();

-- Quem pode mandar uma ocorrência ao tutor: a equipe da escola, ou o professor que a registrou
create or replace function public.tutor_da_ocorrencia(p_ocorrencia uuid)
returns table (professor_id uuid, professor text, perfil_id uuid, enviado boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.nome, p.perfil_id, o.enviado_tutor_em is not null
  from public.ocorrencias o
  join public.tutorias t on t.estudante_id = o.estudante_id
  join public.professores p on p.id = t.professor_id
  where o.id = p_ocorrencia and o.escola_id = public.minha_escola()
    and (not public.sou_professor() or o.registrado_por = auth.uid())
$$;

create or replace function public.encaminhar_ao_tutor(p_ocorrencia uuid)
returns text language plpgsql security definer set search_path = public as $$
declare t record;
begin
  select * into t from public.tutor_da_ocorrencia(p_ocorrencia);
  if not found then raise exception 'Este aluno ainda não tem tutor.'; end if;
  if t.perfil_id is null then raise exception 'O tutor ainda não tem conta ligada no app.'; end if;
  if t.enviado then return t.professor; end if;
  update public.ocorrencias set enviado_tutor_em = now(), enviado_tutor_por = auth.uid() where id = p_ocorrencia;
  insert into public.avisos_tutor (perfil_id, ocorrencia_id, momento)
  values (t.perfil_id, p_ocorrencia, 'atencao') on conflict do nothing;
  return t.professor;
end $$;

create or replace function public.meus_tutorados()
returns table (id uuid, nome text, ra text, dig_ra text, serie text, ocorrencias bigint, novos bigint)
language sql stable security definer set search_path = public as $$
  select e.id, e.nome, e.ra, e.dig_ra, e.serie,
    (select count(*) from public.ocorrencias o where o.estudante_id = e.id),
    (select count(*) from public.avisos_tutor a join public.ocorrencias o on o.id = a.ocorrencia_id
      where o.estudante_id = e.id and a.perfil_id = auth.uid() and a.lido_em is null)
  from public.estudantes e
  where e.ativo and e.escola_id = public.minha_escola() and public.sou_tutor_de(e.id)
  order by e.nome
$$;

create or replace function public.ocorrencias_do_tutorado(p_estudante uuid)
returns table (id uuid, tipo text, observacao text, disciplina text, ocorrido_em timestamptz,
               autor text, encaminhado_em timestamptz, encaminhamento text, enviado_tutor_em timestamptz)
language sql stable security definer set search_path = public as $$
  select o.id, o.tipo, o.observacao, o.disciplina, o.ocorrido_em,
         coalesce(p.nome, 'Sem nome'), o.encaminhado_em, o.encaminhamento, o.enviado_tutor_em
  from public.ocorrencias o left join public.perfis p on p.id = o.registrado_por
  where o.estudante_id = p_estudante and o.escola_id = public.minha_escola() and public.sou_tutor_de(p_estudante)
  order by o.ocorrido_em desc
$$;

-- Últimas ocorrências de todos os tutorados, registradas por qualquer pessoa
create or replace function public.ocorrencias_dos_meus_tutorados(limite int default 30)
returns table (id uuid, estudante_id uuid, nome text, serie text, tipo text, observacao text, disciplina text,
               ocorrido_em timestamptz, autor text, encaminhado_em timestamptz, encaminhamento text,
               enviado_tutor_em timestamptz, novo boolean)
language sql stable security definer set search_path = public as $$
  select o.id, e.id, e.nome, e.serie, o.tipo, o.observacao, o.disciplina, o.ocorrido_em,
         coalesce(p.nome, 'Sem nome'), o.encaminhado_em, o.encaminhamento, o.enviado_tutor_em,
         exists (select 1 from public.avisos_tutor a
                 where a.ocorrencia_id = o.id and a.perfil_id = auth.uid() and a.lido_em is null)
  from public.ocorrencias o
  join public.estudantes e on e.id = o.estudante_id
  left join public.perfis p on p.id = o.registrado_por
  where o.escola_id = public.minha_escola() and e.ativo and public.sou_tutor_de(e.id)
  order by o.ocorrido_em desc
  limit least(limite, 200)
$$;

create or replace function public.meus_avisos()
returns table (id uuid, momento text, criado_em timestamptz, lido_em timestamptz,
               estudante_id uuid, nome text, serie text, tipo text)
language sql stable security definer set search_path = public as $$
  select a.id, a.momento, a.criado_em, a.lido_em, e.id, e.nome, e.serie, o.tipo
  from public.avisos_tutor a
  join public.ocorrencias o on o.id = a.ocorrencia_id
  join public.estudantes e on e.id = o.estudante_id
  where a.perfil_id = auth.uid() and e.ativo and e.escola_id = public.minha_escola() and public.sou_tutor_de(e.id)
  order by a.criado_em desc
  limit 100
$$;

-- Sem aluno informado, marca todos
create or replace function public.marcar_avisos_lidos(p_estudante uuid default null)
returns void language sql security definer set search_path = public as $$
  update public.avisos_tutor a set lido_em = now()
  from public.ocorrencias o
  where o.id = a.ocorrencia_id and a.perfil_id = auth.uid() and a.lido_em is null
    and (p_estudante is null or o.estudante_id = p_estudante)
$$;

-- Relatório do aluno: o professor vê só as ocorrências que registrou; o tutor vê também as dos outros professores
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
    and (not public.sou_professor() or o.registrado_por = auth.uid() or public.sou_tutor_de(p_estudante))
  order by o.ocorrido_em
$$;

-- ---------------------------------------------------------------------
-- 3. Agenda e registro dos atendimentos (ficha da escola)
--    Só o tutor atual do aluno e os gestores leem; só o tutor escreve.
-- ---------------------------------------------------------------------
create table if not exists public.agendamentos_tutoria (
  id            uuid primary key default gen_random_uuid(),
  escola_id     uuid not null references public.escolas(id) on delete cascade,
  estudante_id  uuid not null references public.estudantes(id) on delete cascade,
  autor_id      uuid references public.perfis(id) on delete set null,
  data          date not null,
  horario       time not null,
  observacao    text,
  criado_em     timestamptz not null default now()
);
create index if not exists agendamentos_tutoria_estudante_idx on public.agendamentos_tutoria (estudante_id, data);
alter table public.agendamentos_tutoria enable row level security;
drop policy if exists agendamentos_tutoria_ler on public.agendamentos_tutoria;
create policy agendamentos_tutoria_ler on public.agendamentos_tutoria for select to authenticated
  using (escola_id = public.minha_escola() and (public.sou_gestor() or public.sou_tutor_de(estudante_id)));
drop policy if exists agendamentos_tutoria_inserir on public.agendamentos_tutoria;
create policy agendamentos_tutoria_inserir on public.agendamentos_tutoria for insert to authenticated
  with check (escola_id = public.minha_escola() and autor_id = auth.uid() and public.sou_tutor_de(estudante_id));
drop policy if exists agendamentos_tutoria_editar on public.agendamentos_tutoria;
create policy agendamentos_tutoria_editar on public.agendamentos_tutoria for update to authenticated
  using (escola_id = public.minha_escola() and public.sou_tutor_de(estudante_id))
  with check (escola_id = public.minha_escola() and public.sou_tutor_de(estudante_id));
drop policy if exists agendamentos_tutoria_apagar on public.agendamentos_tutoria;
create policy agendamentos_tutoria_apagar on public.agendamentos_tutoria for delete to authenticated
  using (escola_id = public.minha_escola() and public.sou_tutor_de(estudante_id));
revoke all on public.agendamentos_tutoria from anon;
grant select, insert, update, delete on public.agendamentos_tutoria to authenticated;

create table if not exists public.registros_tutoria (
  id               uuid primary key default gen_random_uuid(),
  escola_id        uuid not null references public.escolas(id) on delete cascade,
  estudante_id     uuid not null references public.estudantes(id) on delete cascade,
  autor_id         uuid references public.perfis(id) on delete set null,
  data             date not null,
  horario          time not null,
  com_responsavel  boolean not null default false,
  tipos            text[] not null check (cardinality(tipos) > 0 and tipos <@ array['Acadêmico', 'Pessoal', 'Profissional']),
  assunto          text not null check (length(trim(assunto)) > 0),
  orientacoes      text,
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now(),
  -- Encontro da agenda que esta ficha registra. Com a ficha salva, ele sai dos próximos encontros.
  agendamento_id   uuid unique references public.agendamentos_tutoria(id) on delete set null
);
create index if not exists registros_tutoria_estudante_idx on public.registros_tutoria (estudante_id, data desc);
alter table public.registros_tutoria enable row level security;
drop trigger if exists registros_tutoria_atualizado on public.registros_tutoria;
create trigger registros_tutoria_atualizado before update on public.registros_tutoria
  for each row execute function public.tocar_atualizado_em();

drop policy if exists registros_tutoria_ler on public.registros_tutoria;
create policy registros_tutoria_ler on public.registros_tutoria for select to authenticated
  using (escola_id = public.minha_escola() and (public.sou_gestor() or public.sou_tutor_de(estudante_id)));
drop policy if exists registros_tutoria_inserir on public.registros_tutoria;
create policy registros_tutoria_inserir on public.registros_tutoria for insert to authenticated
  with check (escola_id = public.minha_escola() and autor_id = auth.uid() and public.sou_tutor_de(estudante_id)
    and (agendamento_id is null or exists (select 1 from public.agendamentos_tutoria g
      where g.id = agendamento_id and g.estudante_id = registros_tutoria.estudante_id)));
drop policy if exists registros_tutoria_editar on public.registros_tutoria;
create policy registros_tutoria_editar on public.registros_tutoria for update to authenticated
  using (escola_id = public.minha_escola() and autor_id = auth.uid() and public.sou_tutor_de(estudante_id))
  with check (escola_id = public.minha_escola() and autor_id = auth.uid() and public.sou_tutor_de(estudante_id)
    and (agendamento_id is null or exists (select 1 from public.agendamentos_tutoria g
      where g.id = agendamento_id and g.estudante_id = registros_tutoria.estudante_id)));
drop policy if exists registros_tutoria_apagar on public.registros_tutoria;
create policy registros_tutoria_apagar on public.registros_tutoria for delete to authenticated
  using (escola_id = public.minha_escola() and autor_id = auth.uid() and public.sou_tutor_de(estudante_id));
revoke all on public.registros_tutoria from anon;
grant select, insert, update, delete on public.registros_tutoria to authenticated;

-- Leitura com o nome de quem registrou (o professor não lê a tabela de perfis)
create or replace function public.registros_do_aluno(p_estudante uuid)
returns table (id uuid, data date, horario time, com_responsavel boolean, tipos text[], assunto text,
               orientacoes text, autor text, meu boolean)
language sql stable security definer set search_path = public as $$
  select r.id, r.data, r.horario, r.com_responsavel, r.tipos, r.assunto, r.orientacoes,
         coalesce(p.nome, 'Sem nome'), r.autor_id is not distinct from auth.uid()
  from public.registros_tutoria r left join public.perfis p on p.id = r.autor_id
  where r.estudante_id = p_estudante and r.escola_id = public.minha_escola()
    and (public.sou_gestor() or public.sou_tutor_de(p_estudante))
  order by r.data desc, r.horario desc
$$;

-- Encontros marcados que ainda não têm ficha: os meus (tutor) ou os da escola (gestor)
create or replace function public.agenda_tutoria()
returns table (id uuid, data date, horario time, observacao text, estudante_id uuid, nome text, serie text,
               professor_id uuid, professor text)
language sql stable security definer set search_path = public as $$
  select g.id, g.data, g.horario, g.observacao, e.id, e.nome, e.serie, p.id, p.nome
  from public.agendamentos_tutoria g
  join public.estudantes e on e.id = g.estudante_id
  join public.tutorias t on t.estudante_id = e.id
  join public.professores p on p.id = t.professor_id
  where g.escola_id = public.minha_escola() and e.ativo
    and (public.sou_gestor() or public.sou_tutor_de(e.id))
    and not exists (select 1 from public.registros_tutoria r where r.agendamento_id = g.id)
  order by g.data, g.horario
$$;

-- ---------------------------------------------------------------------
-- 4. Notificação no celular
-- ---------------------------------------------------------------------
create extension if not exists pg_net;

-- Chaves do envio (criadas pela função avisar-tutor no primeiro uso) e endereço da função
create table if not exists public.config_push (
  id             int primary key default 1 check (id = 1),
  url_funcao     text not null,
  chave_publica  text,
  chave_privada  text
);
alter table public.config_push enable row level security;
revoke all on public.config_push from anon, authenticated;
grant select, update on public.config_push to service_role;

-- Aparelhos que aceitaram receber notificações
create table if not exists public.inscricoes_push (
  endpoint   text primary key,
  perfil_id  uuid not null references public.perfis(id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  criado_em  timestamptz not null default now()
);
create index if not exists inscricoes_push_perfil_idx on public.inscricoes_push (perfil_id);
alter table public.inscricoes_push enable row level security;
revoke all on public.inscricoes_push from anon, authenticated;
grant select, delete on public.inscricoes_push to service_role;

-- O aparelho passa a ser de quem está logado nele agora
create or replace function public.salvar_inscricao_push(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.minha_escola() is null then raise exception 'Acesso negado'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 2000 then raise exception 'Inscrição inválida.'; end if;
  insert into public.inscricoes_push (endpoint, perfil_id, p256dh, auth)
  values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update set perfil_id = excluded.perfil_id, p256dh = excluded.p256dh, auth = excluded.auth;
end $$;
create or replace function public.remover_inscricao_push(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from public.inscricoes_push where endpoint = p_endpoint and perfil_id = auth.uid()
$$;

-- Cada aviso novo chama a função que envia a notificação. Uma falha aqui não impede salvar a ocorrência.
create or replace function public.enviar_push_do_aviso()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_url text;
begin
  select url_funcao into v_url from public.config_push where id = 1;
  if v_url is not null and exists (select 1 from public.inscricoes_push where perfil_id = new.perfil_id) then
    perform net.http_post(url := v_url, body := jsonb_build_object(
      case tg_table_name when 'resumos_tutoria' then 'resumo_id' else 'aviso_id' end, new.id));
  end if;
  return new;
exception when others then
  raise warning 'Notificação não enviada: %', sqlerrm;
  return new;
end $$;
drop trigger if exists avisos_tutor_push on public.avisos_tutor;
create trigger avisos_tutor_push after insert on public.avisos_tutor
  for each row execute function public.enviar_push_do_aviso();

-- Resumo semanal para os gestores: toda segunda às 7h de São Paulo (10h UTC), sobre a semana anterior.
-- Aqui só sai a notificação; os números o app calcula na hora, na tela "Atendimentos da semana".
create extension if not exists pg_cron;
create table if not exists public.resumos_tutoria (
  id         uuid primary key default gen_random_uuid(),
  perfil_id  uuid not null references public.perfis(id) on delete cascade,
  semana     date not null,
  criado_em  timestamptz not null default now(),
  push_em    timestamptz,
  unique (perfil_id, semana)
);
alter table public.resumos_tutoria enable row level security;
revoke all on public.resumos_tutoria from anon, authenticated;
grant select, update on public.resumos_tutoria to service_role;
drop trigger if exists resumos_tutoria_push on public.resumos_tutoria;
create trigger resumos_tutoria_push after insert on public.resumos_tutoria
  for each row execute function public.enviar_push_do_aviso();

create or replace function public.gerar_resumos_tutoria()
returns void language sql security definer set search_path = public as $$
  insert into public.resumos_tutoria (perfil_id, semana)
  select p.id, date_trunc('week', now() at time zone 'America/Sao_Paulo')::date - 7
  from public.perfis p
  where p.ativo and p.papel in ('gestor', 'admin')
    and exists (select 1 from public.inscricoes_push i where i.perfil_id = p.id)
    and exists (select 1 from public.tutorias t where t.escola_id = p.escola_id)
  on conflict do nothing
$$;
select cron.schedule('resumo-semanal-tutoria', '0 10 * * 1', 'select public.gerar_resumos_tutoria()');

-- ---------------------------------------------------------------------
-- 5. Permissões e endereço da função
-- ---------------------------------------------------------------------
revoke all on function public.conta_da_minha_escola(uuid), public.sou_tutor_de(uuid), public.avisar_tutor(),
  public.meus_tutorados(), public.tutor_da_ocorrencia(uuid), public.encaminhar_ao_tutor(uuid),
  public.ocorrencias_do_tutorado(uuid), public.ocorrencias_dos_meus_tutorados(int), public.meus_avisos(), public.marcar_avisos_lidos(uuid),
  public.registros_do_aluno(uuid), public.agenda_tutoria(), public.salvar_inscricao_push(text, text, text), public.remover_inscricao_push(text),
  public.enviar_push_do_aviso() from public, anon;
revoke all on function public.gerar_resumos_tutoria() from public, anon, authenticated;
grant execute on function public.conta_da_minha_escola(uuid), public.sou_tutor_de(uuid), public.meus_tutorados(),
  public.tutor_da_ocorrencia(uuid), public.encaminhar_ao_tutor(uuid),
  public.ocorrencias_do_tutorado(uuid), public.ocorrencias_dos_meus_tutorados(int), public.meus_avisos(), public.marcar_avisos_lidos(uuid),
  public.registros_do_aluno(uuid), public.agenda_tutoria(), public.salvar_inscricao_push(text, text, text), public.remover_inscricao_push(text) to authenticated;

-- TROQUE "SEU-PROJETO" pelo código do projeto (o mesmo que está em js/config.js)
insert into public.config_push (id, url_funcao)
values (1, 'https://SEU-PROJETO.supabase.co/functions/v1/avisar-tutor')
on conflict (id) do update set url_funcao = excluded.url_funcao;
