import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import * as XLSX from 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs';
import { SUPABASE_URL, SUPABASE_ANON_KEY, EM_TESTE } from './config.js';
import { lerLinhas, prepararGravacao, normalizarRA } from './importacao.js';
import { gerarPDF, gerarWord, baixar, nomeArquivo, PROVIDENCIAS, gerarRelatorioBimestral, gerarRelatorioIndividual, gerarListaTutorados } from './documentos.js';
import { filtrarAlunos, opcoesFiltros, anoDaSerie, camposFaltando } from './filtros.js';
import { lerProfessores, agruparTutorias, contarAtendimentos, semanaAnterior, segundaDaSemana, somarDias, TIPOS_TUTORIA } from './tutoria.js';
import { separarContatos, csvGoogle } from './contatos.js';
import { temPush, ehIphone, pushLigado, ligarPush, desligarPush } from './push.js';
import { TIPOS, TIPOS_SALA, opcoesTipos, ehSala, mensagemWhats, linkWhats, contarPorTipo, agoraLocal, inicioDoDia, fimDoDia, proximaTurma } from './ocorrencias.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const CHAVE_BACKUP = EM_TESTE ? 'cj_ultimo_backup_teste' : 'cj_ultimo_backup';

const estado = { usuario: null, perfil: null, escola: null };
const $tela = document.getElementById('tela');

// ------------------------------------------------------------------ utilidades
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel) => $tela.querySelector(sel);
const souAdmin = () => estado.perfil?.papel === 'admin';
const souProfessor = () => estado.perfil?.papel === 'professor';
const souGestor = () => ['admin', 'gestor'].includes(estado.perfil?.papel);
const NOMES_PAPEL = { admin: 'Administrador', gestor: 'Gestor', operador: 'Operador', professor: 'Professor' };

function aviso(msg, erro = false) {
  const el = document.getElementById('aviso');
  el.textContent = msg;
  el.className = 'aviso' + (erro ? ' erro' : '');
  el.hidden = false;
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => { el.hidden = true; }, erro ? 6000 : 3500);
}

function traduzErro(e) {
  const m = e?.message || String(e);
  if (/Invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.';
  if (/não foi autorizado|Database error saving new user/i.test(m)) return 'Este e-mail não foi autorizado. Peça um convite ao administrador.';
  if (/already registered|already been registered/i.test(m)) return 'Este e-mail já tem conta. Use "Entrar".';
  if (/Password should be at least/i.test(m)) return 'A senha precisa ter pelo menos 6 caracteres.';
  if (/Email not confirmed/i.test(m)) return 'Confirme seu e-mail pelo link que enviamos antes de entrar.';
  if (/schema cache/i.test(m)) return 'O app foi atualizado. Copie o que você escreveu, recarregue a página e tente de novo.';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Sem conexão com a internet.';
  return m;
}

// Tira caracteres que atrapalham a busca; RA digitado com zeros à esquerda vira o RA salvo
function limparBusca(v) {
  const t = String(v || '').trim().replace(/[%,()]/g, ' ');
  return /^\d+$/.test(t) ? normalizarRA(t) : t;
}

function dataBR(iso) {
  if (!iso) return '';
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}

function telaCabecalho(titulo, podeVoltar) {
  document.getElementById('tituloTela').textContent = titulo;
  document.getElementById('btnVoltar').hidden = !podeVoltar;
  document.getElementById('btnSair').hidden = !estado.usuario;
  document.getElementById('nomeEscolaTopo').textContent = estado.escola?.nome || '';
}

document.getElementById('btnVoltar').onclick = () => { location.hash = '#inicio'; };
document.getElementById('btnSair').onclick = async () => {
  // O aparelho pode ser de uso comum: quem sai deixa de receber avisos nele
  await desligarPush(sb).catch(() => {});
  await sb.auth.signOut();
  Object.assign(estado, { usuario: null, perfil: null, escola: null, avisosNovos: undefined });
  atualizarSino();
  location.hash = '#entrar';
  rotear();
};

// Sino com os avisos do tutor. Sem tutorados não há avisos, e o sino fica escondido.
async function atualizarSino() {
  const sino = document.getElementById('btnAvisos');
  if (!estado.perfil) { sino.hidden = true; return; }
  const { data, error } = await sb.rpc('meus_avisos');
  if (error || !estado.perfil) return;
  const novos = data.filter((a) => !a.lido_em).length;
  sino.hidden = !data.length;
  sino.classList.toggle('com-novos', novos > 0);
  sino.textContent = novos ? `🔔 ${novos}` : '🔔';
  sino.setAttribute('aria-label', novos ? `Avisos: ${novos} novos` : 'Avisos');
  if (estado.avisosNovos !== undefined && novos > estado.avisosNovos) aviso('🔔 Novo aviso sobre um tutorado seu.');
  estado.avisosNovos = novos;
}
document.getElementById('btnAvisos').onclick = () => { location.hash = '#avisos'; };
setInterval(() => { if (!document.hidden) atualizarSino(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) atualizarSino(); });

// ------------------------------------------------------------------ sessão
async function carregarSessao() {
  const { data: { session } } = await sb.auth.getSession();
  estado.usuario = session?.user || null;
  estado.perfil = null; estado.escola = null;
  if (!estado.usuario) return;
  const { data: perfil } = await sb.from('perfis').select('*').eq('id', estado.usuario.id).maybeSingle();
  estado.perfil = perfil && perfil.ativo ? perfil : null;
  if (estado.perfil) {
    const { data: escola } = await sb.from('escolas').select('*').eq('id', estado.perfil.escola_id).single();
    estado.escola = escola;
  }
}

// ------------------------------------------------------------------ rotas
const rotas = {
  inicio: telaInicio,
  alunos: telaAlunos,
  aluno: telaAluno,
  importar: telaImportar,
  contatos: telaContatos,
  escola: telaEscola,
  usuarios: telaUsuarios,
  registro: telaRegistro,
  historico: telaHistorico,
  'editar-aluno': telaEditarAluno,
  'novo-aluno': () => telaEditarAluno(),
  oficios: telaOficios,
  'oficio-novo': telaOficioNovo,
  backup: telaBackup,
  virada: telaVirada,
  tutoria: telaTutoria,
  professores: telaProfessores,
  'tutoria-aluno': telaTutoriaAluno,
  'resumo-tutoria': telaResumoTutoria,
  'lista-tutorados': telaListaTutorados,
  tutorados: telaTutorados,
  avisos: telaAvisos,
  minhas: telaMinhas,
  perfil: telaPerfil,
  encaminhamentos: telaEncaminhamentos,
  relatorios: telaRelatorios,
  'relatorio-aluno': telaRelatorioAluno,
};

async function rotear() {
  const [nome, param] = (location.hash.slice(1) || 'inicio').split('/');
  if (!estado.usuario) return telaEntrar();
  if (!estado.perfil) return telaSemAcesso();
  if (nome === 'encaminhamentos' && !souGestor()) { location.hash = '#inicio'; return; }
  const liberadasProfessor = ['inicio', 'registro', 'minhas', 'perfil', 'relatorio-aluno', 'tutorados', 'avisos'];
  if (souProfessor() && estado.perfil.perfil_completo === false && nome !== 'perfil') { location.hash = '#perfil'; return; }
  const fn = (souProfessor() && !liberadasProfessor.includes(nome)) ? telaInicio : (rotas[nome] || telaInicio);
  atualizarSino();
  try {
    await fn(param ? decodeURIComponent(param) : undefined);
  } catch (e) {
    console.error(e);
    aviso(traduzErro(e), true);
  }
}
window.addEventListener('hashchange', rotear);

// ------------------------------------------------------------------ entrar
function telaEntrar(modo = 'entrar') {
  telaCabecalho('Diário da Gestão', false);
  const primeiro = modo === 'primeiro';
  $tela.innerHTML = `
    <div class="cartao">
      <h2>${primeiro ? 'Primeiro acesso' : 'Entrar'}</h2>
      <p class="suave">${primeiro
        ? 'Use o e-mail que o administrador autorizou e crie sua senha.'
        : 'Acesso restrito às pessoas autorizadas pela escola.'}</p>
      <form id="form">
        <label>E-mail<input type="email" id="email" autocomplete="email" required></label>
        <label>Senha<input type="password" id="senha" autocomplete="${primeiro ? 'new-password' : 'current-password'}" minlength="6" required></label>
        ${primeiro ? '<label>Repita a senha<input type="password" id="senha2" autocomplete="new-password" minlength="6" required></label>' : ''}
        <button class="botao" type="submit">${primeiro ? 'Criar minha senha' : 'Entrar'}</button>
      </form>
      <button class="link" id="trocar">${primeiro ? 'Já tenho senha' : 'Primeiro acesso? Crie sua senha'}</button>
      ${primeiro ? '' : '<button class="link" id="esqueci" style="display:block">Esqueci minha senha</button>'}
    </div>`;
  $('#trocar').onclick = () => telaEntrar(primeiro ? 'entrar' : 'primeiro');
  $('#esqueci')?.addEventListener('click', async () => {
    const email = $('#email').value.trim();
    if (!email) return aviso('Digite seu e-mail primeiro.', true);
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    aviso(error ? traduzErro(error) : 'Se o e-mail tiver conta, enviamos um link para criar nova senha.', !!error);
  });
  $('#form').onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = ev.submitter; btn.disabled = true;
    const email = $('#email').value.trim().toLowerCase();
    const senha = $('#senha').value;
    try {
      if (primeiro) {
        if (senha !== $('#senha2').value) throw new Error('As senhas não são iguais.');
        const { data, error } = await sb.auth.signUp({ email, password: senha });
        if (error) throw error;
        if (!data.session) { aviso('Conta criada. Confirme pelo link enviado ao seu e-mail e depois entre.'); return telaEntrar(); }
      } else {
        const { error } = await sb.auth.signInWithPassword({ email, password: senha });
        if (error) throw error;
      }
      await carregarSessao();
      location.hash = '#inicio';
      rotear();
    } catch (e) {
      aviso(traduzErro(e), true);
    } finally { btn.disabled = false; }
  };
}

function telaSemAcesso() {
  telaCabecalho('Diário da Gestão', false);
  $tela.innerHTML = `<div class="cartao"><h2>Sem acesso</h2>
    <p>Sua conta (${esc(estado.usuario.email)}) não está liberada para nenhuma escola. Fale com o administrador.</p></div>`;
}

function telaNovaSenha() {
  telaCabecalho('Nova senha', false);
  $tela.innerHTML = `<div class="cartao"><h2>Criar nova senha</h2>
    <form id="form"><label>Nova senha<input type="password" id="senha" minlength="6" autocomplete="new-password" required></label>
    <button class="botao">Salvar senha</button></form></div>`;
  $('#form').onsubmit = async (ev) => {
    ev.preventDefault();
    const { error } = await sb.auth.updateUser({ password: $('#senha').value });
    if (error) return aviso(traduzErro(error), true);
    aviso('Senha alterada.');
    await carregarSessao(); location.hash = '#inicio'; rotear();
  };
}

// ------------------------------------------------------------------ início
async function telaInicio() {
  telaCabecalho('Diário da Gestão', false);
  const { data: tutorados } = await sb.rpc('meus_tutorados');
  const novos = (tutorados || []).reduce((n, a) => n + a.novos, 0);
  const cartaoTutorados = tutorados?.length || souProfessor() ? `<a href="#tutorados" class="${novos ? 'destaque' : ''}"><span class="ic">🧭</span><strong>Meus tutorados</strong>
        <small>${novos ? `<b>${novos} aviso${novos > 1 ? 's' : ''} novo${novos > 1 ? 's' : ''}</b>` : tutorados?.length ? `${qtdAlunos(tutorados.length)}, agenda e fichas` : 'Agenda e fichas'}</small></a>` : '';
  if (souProfessor()) {
    $tela.innerHTML = `
      <div class="cartao"><p>Olá${estado.perfil.nome ? ', ' + esc(estado.perfil.nome) : ''}!</p>
        <p class="suave">Registre aqui as ocorrências de sala de aula. A gestão da escola acompanha os registros.</p></div>
      ${tutorados?.length ? await cartaoOcorrenciasTutorados(3) : ''}
      <nav class="menu">
        ${cartaoTutorados}
        <a href="#registro"><span class="ic">📋</span><strong>Registrar ocorrência</strong><small>Sala de aula</small></a>
        <a href="#minhas"><span class="ic">🗂️</span><strong>Meus registros</strong><small>O que eu registrei</small></a>
        <a href="#relatorio-aluno"><span class="ic">🖨️</span><strong>Relatório do aluno</strong><small>Para atendimento aos pais</small></a>
        <a href="#perfil"><span class="ic">👤</span><strong>Meu perfil</strong><small>Nome e disciplinas</small></a>
      </nav>`;
    return;
  }
  const { count } = await sb.from('estudantes').select('id', { count: 'exact', head: true }).eq('ativo', true);
  let pendentes = 0, tutoria = 'Alunos de cada tutor';
  if (souGestor()) {
    const segunda = segundaDaSemana(agoraLocal().slice(0, 10));
    const [feitos, agenda] = await Promise.all([
      sb.from('registros_tutoria').select('id', { count: 'exact', head: true }).gte('data', segunda).lte('data', somarDias(segunda, 6)),
      sb.rpc('agenda_tutoria'),
    ]);
    if (feitos.count || agenda.data?.length) tutoria = `${qtdAtendimentos(feitos.count)} na semana, ${agenda.data?.length || 0} agendado${agenda.data?.length === 1 ? '' : 's'}`;
    const r = await sb.from('ocorrencias').select('id', { count: 'exact', head: true }).in('tipo', TIPOS_SALA).is('encaminhado_em', null);
    pendentes = r.count || 0;
  }
  $tela.innerHTML = `
    <div class="cartao">
      <p>Olá${estado.perfil.nome ? ', ' + esc(estado.perfil.nome) : ''}! <span class="suave">${count ?? 0} estudantes cadastrados.</span></p>
    </div>
    <nav class="menu">
      ${cartaoTutorados}
      ${souGestor() ? `<a href="#encaminhamentos" class="${pendentes ? 'destaque' : ''}"><span class="ic">📨</span><strong>Encaminhamentos</strong>
        <small>${pendentes ? `<b>${pendentes} pendente${pendentes > 1 ? 's' : ''}</b>` : 'Nenhum pendente'}</small></a>` : ''}
      <a href="#alunos"><span class="ic">🧑‍🎓</span><strong>Estudantes</strong><small>Buscar e ver a ficha</small></a>
      <a href="#importar"><span class="ic">📥</span><strong>Importar planilha</strong><small>Excel ou CSV</small></a>
      <a href="#contatos"><span class="ic">📇</span><strong>Baixar contatos</strong><small>Alunos para o Google Contatos</small></a>
      <a href="#registro"><span class="ic">📋</span><strong>Registro diário</strong><small>Atraso, saída, sala de aula</small></a>
      <a href="#historico"><span class="ic">🔎</span><strong>Histórico</strong><small>Ocorrências e totais</small></a>
      <a href="#oficios"><span class="ic">📝</span><strong>Ofícios</strong><small>Conselho Tutelar</small></a>
      ${souGestor() ? `<a href="#tutoria"><span class="ic">🤝</span><strong>Tutoria</strong><small>${tutoria}</small></a>` : ''}
      <a href="#relatorios"><span class="ic">📊</span><strong>Relatórios</strong><small>Bimestral em PDF</small></a>
      ${souAdmin() ? `
      <a href="#escola"><span class="ic">🏫</span><strong>Dados da escola</strong><small>Cabeçalho, logo, diretor</small></a>
      <a href="#usuarios"><span class="ic">👥</span><strong>Usuários</strong><small>Quem pode acessar</small></a>
      <a href="#backup"><span class="ic">💾</span><strong>Backup</strong><small>Baixar todos os dados</small></a>
      <a href="#virada"><span class="ic">🎓</span><strong>Virada do ano</strong><small>Passar as turmas para o ano seguinte</small></a>` : ''}
      <a href="#perfil"><span class="ic">👤</span><strong>Meu perfil</strong><small>Nome completo</small></a>
    </nav>`;
}

// ------------------------------------------------------------------ estudantes
async function telaAlunos() {
  telaCabecalho('Estudantes', true);
  const salvo = JSON.parse(sessionStorage.getItem('filtrosAlunos') || '{}');
  $tela.innerHTML = `
    <div class="cartao">
      <label>Buscar por nome, RA ou série<input id="busca" type="search" placeholder="Ex.: João, 114514302, 9°A" autocomplete="off"></label>
      <div class="duas" style="margin-top:10px">
        <label>Ano<select id="fAno"><option value="">Todos</option></select></label>
        <label>Série / turma<select id="fTurma"><option value="">Todas</option></select></label>
      </div>
      <label class="caixa" style="margin-top:12px"><input type="checkbox" id="incompletos"> Só cadastros incompletos</label>
      <label class="caixa" style="margin-top:8px"><input type="checkbox" id="inativos"> Mostrar também os inativos</label>
      <button class="link" id="limparFiltros" hidden>Limpar filtros</button>
    </div>
    <a class="botao" href="#novo-aluno" style="margin:-4px 0 14px">➕ Cadastrar estudante</a>
    <div class="cartao"><p class="suave" id="contagem" style="margin-bottom:4px"></p><ul class="lista" id="lista"><li class="suave">Carregando…</li></ul></div>`;
  let alunos;
  try {
    alunos = await buscarTudo('estudantes', 'id,nome,ra,dig_ra,serie,ativo,data_nascimento,responsavel,telefone,endereco', 'nome');
  } catch (e) { return aviso(traduzErro(e), true); }
  const { anos, turmas } = opcoesFiltros(alunos);
  $('#fAno').insertAdjacentHTML('beforeend', anos.map((n) => `<option value="${esc(n)}">${esc(n)}º ano</option>`).join(''));
  const preencherTurmas = () => {
    const ano = $('#fAno').value, atual = $('#fTurma').value;
    const lista = turmas.filter((t) => !ano || anoDaSerie(t) === ano);
    $('#fTurma').innerHTML = '<option value="">Todas</option>' + lista.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
    $('#fTurma').value = lista.includes(atual) ? atual : '';
  };
  $('#busca').value = salvo.termo || '';
  $('#fAno').value = anos.includes(salvo.ano) ? salvo.ano : '';
  preencherTurmas();
  $('#fTurma').value = turmas.includes(salvo.turma) && (!$('#fAno').value || anoDaSerie(salvo.turma) === $('#fAno').value) ? salvo.turma : '';
  $('#incompletos').checked = !!salvo.incompletos;
  $('#inativos').checked = !!salvo.inativos;

  const MAX = 300;
  const listar = () => {
    const f = { termo: limparBusca($('#busca').value), ano: $('#fAno').value, turma: $('#fTurma').value,
      incompletos: $('#incompletos').checked, inativos: $('#inativos').checked };
    sessionStorage.setItem('filtrosAlunos', JSON.stringify(f));
    const filtrando = !!(f.termo || f.ano || f.turma || f.incompletos);
    $('#limparFiltros').hidden = !filtrando && !f.inativos;
    const achados = filtrarAlunos(alunos, f);
    $('#contagem').textContent = (achados.length === 1 ? '1 estudante' : `${achados.length} estudantes`)
      + (achados.length > MAX ? ` (mostrando os ${MAX} primeiros; use os filtros para achar os outros)` : '');
    $('#lista').innerHTML = achados.length
      ? achados.slice(0, MAX).map((a) => {
        const falta = camposFaltando(a);
        return `<li><button class="item" data-id="${a.id}">
          <div class="nome">${esc(a.nome)}${a.ativo ? '' : ' <span class="etiqueta">inativo</span>'}${falta.length ? ' <span class="etiqueta vermelha">incompleto</span>' : ''}</div>
          <div class="detalhe">RA ${esc(a.ra)}${a.dig_ra ? '-' + esc(a.dig_ra) : ''} · ${esc(a.serie || 'sem série')}</div>
          ${falta.length && f.incompletos ? `<div class="detalhe">Falta: ${esc(falta.join(', '))}</div>` : ''}</button></li>`;
      }).join('')
      : `<li class="suave">${alunos.length ? 'Nenhum estudante encontrado com esses filtros.' : 'Nenhum estudante cadastrado. Importe a planilha.'}</li>`;
    $tela.querySelectorAll('button.item').forEach((b) => { b.onclick = () => { location.hash = '#aluno/' + b.dataset.id; }; });
  };
  let t;
  $('#busca').oninput = () => { clearTimeout(t); t = setTimeout(listar, 200); };
  $('#fAno').onchange = () => { preencherTurmas(); listar(); };
  $('#fTurma').onchange = listar;
  $('#incompletos').onchange = listar;
  $('#inativos').onchange = listar;
  $('#limparFiltros').onclick = () => {
    $('#busca').value = ''; $('#fAno').value = ''; preencherTurmas(); $('#fTurma').value = '';
    $('#incompletos').checked = false; $('#inativos').checked = false; listar();
  };
  listar();
}

async function telaAluno(id) {
  telaCabecalho('Ficha do estudante', true);
  const [{ data: a, error }, { data: ocs, error: e2 }] = await Promise.all([
    sb.from('estudantes').select('*').eq('id', id).single(),
    sb.from('ocorrencias').select('id,tipo,observacao,disciplina,ocorrido_em,registrado_por,encaminhado_em,encaminhamento,enviado_tutor_em').eq('estudante_id', id).order('ocorrido_em', { ascending: false }),
  ]);
  if (error || e2) throw error || e2;
  await carregarNomes();
  const { data: tutoria } = await sb.from('tutorias').select('professores(nome)').eq('estudante_id', id).maybeSingle();
  const { data: regs } = souGestor() ? await sb.rpc('registros_do_aluno', { p_estudante: id }) : { data: null };
  const { data: turmasAnt } = await sb.from('turmas_historico').select('ano,serie').eq('estudante_id', id).order('ano', { ascending: false });
  const campo = (rotulo, valor) => `<dt>${rotulo}</dt><dd>${esc(valor) || '—'}</dd>`;
  const tel = (a.telefone || '').replace(/\D/g, '');
  $tela.innerHTML = `
    <div class="cartao">
      <h2>${esc(a.nome)}${a.ativo ? '' : ' <span class="etiqueta">inativo</span>'}</h2>
      <p class="suave">RA ${esc(a.ra)}${a.dig_ra ? '-' + esc(a.dig_ra) : ''} · ${esc(a.serie || 'sem série')}</p>
      <p class="suave">🤝 Tutor: ${esc(tutoria?.professores?.nome || 'ainda não definido')}</p>
      <a class="botao" href="#registro/${a.id}">📋 Registrar ocorrência</a>
      <a class="botao secundario" href="#relatorio-aluno/${a.id}">🖨️ Relatório para atendimento aos pais</a>
      <a class="botao secundario" href="#editar-aluno/${a.id}">✏️ Editar dados e contatos</a>
      <a class="botao secundario" href="#oficio-novo/${a.id}">📝 Gerar ofício ao Conselho Tutelar</a>
      ${tel ? `<a class="botao secundario" href="tel:${tel}">📞 Ligar para o responsável</a>` : ''}
    </div>
    <div class="cartao">
      <h2>Frequência</h2>
      ${graficoBarras(contarPorTipo(ocs))}
    </div>
    <div class="cartao">
      <h2>Linha do tempo (${ocs.length})</h2>
      ${listaOcorrencias(ocs, false)}
    </div>
    ${regs ? `<div class="cartao"><h2>Registros de tutoria (${regs.length})</h2>
      ${listaRegistros(regs.map((r) => ({ ...r, meu: false })))}</div>` : ''}
    <details class="cartao">
      <summary><strong>Dados cadastrais</strong></summary>
      <dl class="ficha">
        ${campo('Data de nascimento', dataBR(a.data_nascimento))}
        ${campo('Responsável', a.responsavel)}
        ${campo('Telefone', a.telefone)}
        ${campo('Mãe', a.mae)}
        ${campo('Pai', a.pai)}
        ${campo('Endereço', [a.endereco, a.bairro, a.cep && 'CEP ' + a.cep].filter(Boolean).join(' · '))}
        ${turmasAnt?.length ? campo('Turmas anteriores', turmasAnt.map((h) => `${h.ano}: ${h.serie}`).join(' · ')) : ''}
      </dl>
      <p class="suave" style="margin-top:10px">Atualizado em ${new Date(a.atualizado_em).toLocaleString('pt-BR')}</p>
    </details>`;
  ligarApagar(() => telaAluno(id));
}

function graficoBarras(grupos) {
  const max = Math.max(1, ...grupos.map((g) => g.total));
  return `<div class="barras">${grupos.map((g) => `
    <div class="barra-linha"><span class="barra-rotulo">${esc(g.nome)}</span>
      <span class="barra-trilho"><span class="barra" style="width:${(g.total / max) * 100}%;background:${g.cor}"></span></span>
      <strong class="barra-num">${g.total}</strong></div>`).join('')}</div>`;
}

function dataHora(iso) {
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

async function carregarNomes() {
  if (!estado.nomes) {
    const { data } = await sb.rpc('nomes_usuarios');
    estado.nomes = Object.fromEntries((data || []).map((u) => [u.id, u]));
  }
  return estado.nomes;
}

function quemRegistrou(o) {
  const u = estado.nomes?.[o.registrado_por];
  return u ? ` · por ${esc(u.nome)}${u.papel === 'professor' ? ' (prof.)' : ''}` : '';
}

function listaOcorrencias(ocs, comAluno) {
  if (!ocs.length) return '<p class="suave">Nenhuma ocorrência registrada.</p>';
  return `<ul class="lista">${ocs.map((o) => `<li>
    <div class="linha"><span class="etiqueta ${o.tipo.includes('Notificação') || o.tipo === 'Contato Inicial' ? 'vermelha' : ''}">${esc(o.tipo)}</span>
      <span class="detalhe">${dataHora(o.ocorrido_em)}${quemRegistrou(o)}</span></div>
    ${comAluno && o.estudantes ? `<div class="nome" style="margin-top:6px"><a href="#aluno/${o.estudante_id}">${esc(o.estudantes.nome)}</a>
      <span class="detalhe"> · ${esc(o.estudantes.serie || '')}</span></div>` : ''}
    ${o.disciplina ? `<div class="detalhe" style="margin-top:4px">📚 ${esc(o.disciplina)}</div>` : ''}
    ${ehSala(o.tipo) ? (o.encaminhado_em ? `<div class="detalhe" style="margin-top:4px;color:#22663f">✔️ Encaminhada em ${dataHora(o.encaminhado_em)}${o.encaminhamento ? ': ' + esc(o.encaminhamento) : ''}</div>`
      : '<div class="detalhe" style="margin-top:4px;color:#9b2c2c">⏳ Aguardando encaminhamento da gestão</div>') : ''}
    ${o.enviado_tutor_em ? `<div class="detalhe" style="margin-top:4px">🧭 Encaminhada ao tutor em ${dataHora(o.enviado_tutor_em)}</div>` : ''}
    ${o.observacao ? `<div class="detalhe" style="margin-top:4px">${esc(o.observacao)}</div>` : ''}
    ${souAdmin() ? `<button class="link" data-apagar="${o.id}" style="font-size:.8rem;padding:4px 0">Apagar</button>` : ''}
  </li>`).join('')}</ul>`;
}

function ligarApagar(recarregar) {
  $tela.querySelectorAll('[data-apagar]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Apagar esta ocorrência? Não dá para desfazer.')) return;
      const { error } = await sb.from('ocorrencias').delete().eq('id', b.dataset.apagar);
      if (error) return aviso(traduzErro(error), true);
      aviso('Ocorrência apagada.');
      recarregar();
    };
  });
}

// ------------------------------------------------------------------ registro diário
async function telaRegistro(idAluno) {
  telaCabecalho(souProfessor() ? 'Ocorrência de sala de aula' : 'Registro diário', true);
  let aluno = null;
  if (idAluno && !souProfessor()) {
    const { data } = await sb.from('estudantes').select('id,nome,ra,dig_ra,serie,telefone,responsavel').eq('id', idAluno).maybeSingle();
    aluno = data;
  }
  $tela.innerHTML = `
    <div class="cartao" id="escolha">
      <label>Estudante<input id="busca" type="search" placeholder="Digite nome ou RA" autocomplete="off"></label>
      <ul class="lista" id="sugestoes"></ul>
      <div id="escolhido"></div>
    </div>
    <form class="cartao" id="form" hidden>
      <label>Tipo de registro<select id="tipo">${opcoesTipos(souProfessor() ? TIPOS_SALA : TIPOS)}</select></label>
      <div id="discBox" ${souProfessor() ? '' : 'hidden'}>${campoDisciplina()}</div>
      <label>Data e hora<input type="datetime-local" id="quando" value="${agoraLocal()}" required></label>
      <label>${souProfessor() ? 'O que aconteceu' : 'Ações realizadas pela escola'}<textarea id="obs" rows="3" placeholder="Descreva o que aconteceu e o que foi feito"></textarea></label>
      <button class="botao" type="submit">💾 Salvar registro</button>
    </form>
    <div id="depois"></div>`;

  const escolher = (a) => {
    aluno = a;
    $('#busca').value = '';
    $('#sugestoes').innerHTML = '';
    $('#escolhido').innerHTML = `<div class="linha" style="margin-top:12px"><div>
        <div class="nome">${esc(a.nome)}</div>
        <div class="detalhe">RA ${esc(a.ra)}${a.dig_ra ? '-' + esc(a.dig_ra) : ''} · ${esc(a.serie || '')}${souProfessor() ? '' : ' · ' + esc(a.telefone || 'sem telefone')}</div></div>
      <button class="link" id="trocar">Trocar</button></div>`;
    $('#trocar').onclick = () => { aluno = null; $('#escolhido').innerHTML = ''; $('#form').hidden = true; $('#busca').focus(); };
    $('#form').hidden = false;
    $('#depois').innerHTML = '';
  };

  let t;
  $('#busca').oninput = () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      const termo = limparBusca($('#busca').value);
      if (termo.length < 2) { $('#sugestoes').innerHTML = ''; return; }
      const { data, error } = souProfessor()
        ? await sb.rpc('buscar_alunos', { termo })
        : await sb.from('estudantes').select('id,nome,ra,dig_ra,serie,telefone,responsavel')
          .eq('ativo', true).or(`nome.ilike.%${termo}%,ra.ilike.%${termo}%`).order('nome').limit(8);
      if (error) return aviso(traduzErro(error), true);
      $('#sugestoes').innerHTML = data.length
        ? data.map((a, i) => `<li><button class="item" data-i="${i}"><div class="nome">${esc(a.nome)}</div>
            <div class="detalhe">RA ${esc(a.ra)} · ${esc(a.serie || '')}</div></button></li>`).join('')
        : '<li class="suave">Nenhum estudante encontrado.</li>';
      $tela.querySelectorAll('#sugestoes button.item').forEach((b) => { b.onclick = () => escolher(data[b.dataset.i]); });
    }, 250);
  };

  $('#form').onsubmit = async (ev) => {
    ev.preventDefault();
    if (!aluno) return aviso('Escolha o estudante.', true);
    const btn = ev.submitter; btn.disabled = true;
    const tipo = $('#tipo').value;
    try {
      const { data: nova, error } = await sb.from('ocorrencias').insert({
        escola_id: estado.perfil.escola_id,
        estudante_id: aluno.id,
        tipo,
        observacao: $('#obs').value.trim() || null,
        disciplina: ehSala(tipo) ? lerDisciplina() : null,
        ocorrido_em: new Date($('#quando').value).toISOString(),
        registrado_por: estado.usuario.id,
      }).select('id').single();
      if (error) throw error;
      aviso('✅ Ocorrência registrada.');
      if (souProfessor()) {
        $('#form').hidden = true;
        $('#depois').innerHTML = `<div class="cartao"><p><strong>${esc(tipo)}</strong> registrada para ${esc(aluno.nome)}.</p>
          <div id="paraTutor"></div>
          <button class="botao" id="outro">Registrar outra ocorrência</button>
          <a class="botao secundario" href="#minhas">Ver meus registros</a></div>`;
        $('#outro').onclick = () => telaRegistro();
        $('#obs').value = '';
        botaoTutor(nova.id);
        return;
      }
      const link = linkWhats(aluno.telefone, mensagemWhats(tipo, aluno.nome));
      $('#form').hidden = true;
      $('#depois').innerHTML = `<div class="cartao">
        <p><strong>${esc(tipo)}</strong> registrada para ${esc(aluno.nome)}.</p>
        ${link ? `<a class="botao verde" href="${esc(link)}" target="_blank" rel="noopener">💬 Avisar a família pelo WhatsApp</a>`
               : '<p class="suave" style="margin-top:8px">Sem telefone válido no cadastro para enviar WhatsApp.</p>'}
        <div id="paraTutor"></div>
        <a class="botao secundario" href="#aluno/${aluno.id}">Ver ficha do estudante</a>
        <button class="botao secundario" id="outro">Registrar outro estudante</button></div>`;
      $('#outro').onclick = () => telaRegistro();
      $('#obs').value = '';
      botaoTutor(nova.id);
    } catch (e) {
      aviso(traduzErro(e), true);
    } finally { btn.disabled = false; }
  };

  $('#tipo').onchange = () => { $('#discBox').hidden = !ehSala($('#tipo').value); };
  ligarDisciplina();
  if (aluno) escolher(aluno); else $('#busca').focus();
}

// Depois de registrar: mandar a ocorrência ao tutor do aluno
async function botaoTutor(idOcorrencia) {
  const box = $('#paraTutor');
  const { data, error } = await sb.rpc('tutor_da_ocorrencia', { p_ocorrencia: idOcorrencia });
  if (error) { box.innerHTML = '<p class="suave" style="margin-top:12px">Não consegui ver quem é o tutor deste aluno.</p>'; return; }
  const [t] = data;
  const nota = (html) => { box.innerHTML = `<p class="suave" style="margin-top:12px">${html}</p>`; };
  if (!t) return nota(`Este aluno ainda não tem tutor.${souGestor() ? ' <a href="#tutoria">Escolher em Tutoria</a>' : ''}`);
  if (t.perfil_id === estado.usuario.id) return nota('Você é o tutor deste aluno.');
  if (!t.perfil_id) {
    return nota(`O tutor, ${esc(t.professor)}, ainda não tem conta ligada e não pode ser avisado.${souGestor() ? ` <a href="#tutoria/${t.professor_id}">Ligar a conta</a>` : ''}`);
  }
  box.innerHTML = `<button class="botao" id="btTutor">🧭 Encaminhar para o tutor (${esc(t.professor)})</button>`;
  $('#btTutor').onclick = async () => {
    $('#btTutor').disabled = true;
    const { error: e } = await sb.rpc('encaminhar_ao_tutor', { p_ocorrencia: idOcorrencia });
    if (e) { $('#btTutor').disabled = false; return aviso(traduzErro(e), true); }
    nota(`✔️ Encaminhada para o tutor, ${esc(t.professor)}.`);
    aviso('Ocorrência encaminhada para o tutor.');
  };
}

// ------------------------------------------------------------------ meus registros (professor)
async function telaMinhas() {
  telaCabecalho('Meus registros', true);
  const { data, error } = await sb.rpc('minhas_ocorrencias', { limite: 200 });
  if (error) throw error;
  $tela.innerHTML = `<a class="botao" href="#registro" style="margin:0 0 14px">📋 Registrar ocorrência</a>
    <div class="cartao"><h2>Últimos registros (${data.length})</h2>
    ${data.length ? `<ul class="lista">${data.map((o) => `<li>
      <div class="linha"><span class="etiqueta">${esc(o.tipo)}</span><span class="detalhe">${dataHora(o.ocorrido_em)}</span></div>
      <div class="nome" style="margin-top:6px">${esc(o.nome)} <span class="detalhe">· ${esc(o.serie || '')}${o.disciplina ? ' · ' + esc(o.disciplina) : ''}</span></div>
      ${o.observacao ? `<div class="detalhe" style="margin-top:4px">${esc(o.observacao)}</div>` : ''}
      ${o.encaminhado_em ? `<div class="detalhe" style="margin-top:4px;color:#22663f">✔️ Encaminhada pela gestão${o.encaminhamento ? ': ' + esc(o.encaminhamento) : ''}</div>`
        : '<div class="detalhe" style="margin-top:4px">⏳ Aguardando a gestão</div>'}</li>`).join('')}</ul>`
      : '<p class="suave">Você ainda não registrou ocorrências.</p>'}</div>`;
}

// ------------------------------------------------------------------ histórico
async function telaHistorico() {
  telaCabecalho('Histórico', true);
  const hoje = new Date();
  const trintaDias = new Date(hoje.getTime() - 30 * 86400000);
  const iso = (d) => agoraLocal(d).slice(0, 10);
  $tela.innerHTML = `
    <form class="cartao" id="filtros">
      <label>Nome do estudante<input id="fNome" type="search" autocomplete="off"></label>
      <label>Série<input id="fSerie" type="search" placeholder="Ex.: 9°A" autocomplete="off"></label>
      <label>Tipo<select id="fTipo"><option value="">Todos</option>${opcoesTipos()}</select></label>
      <div class="duas"><label>De<input type="date" id="fDe" value="${iso(trintaDias)}"></label>
        <label>Até<input type="date" id="fAte" value="${iso(hoje)}"></label></div>
      <button class="botao" type="submit">Pesquisar</button>
    </form>
    <div id="resultado"></div>`;

  await carregarNomes();
  const pesquisar = async () => {
    const nome = $('#fNome').value.trim().replace(/[%,()]/g, ' ');
    const serie = $('#fSerie').value.trim().replace(/[%,()]/g, ' ');
    let q = sb.from('ocorrencias')
      .select('id,tipo,observacao,disciplina,ocorrido_em,registrado_por,encaminhado_em,encaminhamento,estudante_id,estudantes!inner(nome,serie,ra)')
      .order('ocorrido_em', { ascending: false }).limit(500);
    if (nome) q = q.ilike('estudantes.nome', `%${nome}%`);
    if (serie) q = q.ilike('estudantes.serie', `%${serie}%`);
    if ($('#fTipo').value) q = q.eq('tipo', $('#fTipo').value);
    if ($('#fDe').value) q = q.gte('ocorrido_em', inicioDoDia($('#fDe').value));
    if ($('#fAte').value) q = q.lte('ocorrido_em', fimDoDia($('#fAte').value));
    const { data, error } = await q;
    if (error) return aviso(traduzErro(error), true);
    $('#resultado').innerHTML = `
      <div class="cartao"><h2>Totais (${data.length}${data.length === 500 ? '+, mostrando os 500 mais recentes' : ''})</h2>
        ${graficoBarras(contarPorTipo(data))}</div>
      <div class="cartao"><h2>Ocorrências</h2>${listaOcorrencias(data, true)}</div>`;
    ligarApagar(pesquisar);
  };
  $('#filtros').onsubmit = (ev) => { ev.preventDefault(); pesquisar(); };
  await pesquisar();
}

// ------------------------------------------------------------------ cadastrar / editar estudante
async function telaEditarAluno(id) {
  const novo = !id;
  telaCabecalho(novo ? 'Cadastrar estudante' : 'Editar estudante', true);
  let a = { ativo: true };
  if (!novo) {
    const { data, error } = await sb.from('estudantes').select('*').eq('id', id).single();
    if (error) throw error;
    a = data;
  }
  const campo = (k, rotulo, extra = '') => `<label>${rotulo}<input id="${k}" value="${esc(a[k])}" ${extra}></label>`;
  $tela.innerHTML = `
    <form id="form">
      <div class="cartao">
        <h2>Identificação</h2>
        ${campo('nome', 'Nome completo *', 'required')}
        <div class="duas">${campo('ra', 'RA *', 'required inputmode="numeric"')}${campo('dig_ra', 'Dígito do RA', 'maxlength="2"')}</div>
        ${campo('serie', 'Série / turma', 'placeholder="Ex.: 9°A"')}
        <label>Data de nascimento<input type="date" id="data_nascimento" value="${esc(a.data_nascimento || '')}"></label>
      </div>
      <div class="cartao">
        <h2>Contatos</h2>
        ${campo('responsavel', 'Responsável')}
        ${campo('telefone', 'Telefone / WhatsApp', 'type="tel" inputmode="tel" placeholder="(11) 99999-9999"')}
        ${campo('mae', 'Mãe')}
        ${campo('pai', 'Pai')}
      </div>
      <div class="cartao">
        <h2>Endereço</h2>
        ${campo('endereco', 'Rua e número')}
        ${campo('bairro', 'Bairro')}
        ${campo('cep', 'CEP', 'inputmode="numeric" placeholder="00000-000"')}
      </div>
      ${novo ? '' : `<div class="cartao"><label class="caixa"><input type="checkbox" id="ativo" ${a.ativo ? 'checked' : ''}>
        Estudante ativo na escola</label>
        <p class="suave">Desmarque se o aluno foi transferido ou saiu. O histórico continua guardado.</p></div>`}
      <button class="botao" type="submit">💾 Salvar</button>
      <a class="botao secundario" href="${novo ? '#alunos' : '#aluno/' + a.id}">Cancelar</a>
    </form>
    ${!novo && souAdmin() ? `<div class="cartao" style="margin-top:24px;border-color:#f5c2c2">
      <h2 style="color:var(--vermelho)">Excluir estudante</h2>
      <p class="suave">Apaga o estudante e também todas as ocorrências e ofícios dele. Use para dados de teste ou cadastro errado.
      Para aluno transferido, prefira desmarcar "Estudante ativo".</p>
      <button class="botao perigo" id="excluir" type="button">🗑️ Excluir definitivamente</button></div>` : ''}`;
  $('#excluir')?.addEventListener('click', async () => {
    const [{ count: nOc }, { count: nOf }] = await Promise.all([
      sb.from('ocorrencias').select('id', { count: 'exact', head: true }).eq('estudante_id', a.id),
      sb.from('oficios').select('id', { count: 'exact', head: true }).eq('estudante_id', a.id),
    ]);
    if (!confirm(`Excluir ${a.nome} definitivamente?\n\nTambém serão apagadas ${nOc || 0} ocorrência(s) e ${nOf || 0} ofício(s). Não dá para desfazer.`)) return;
    const { data: apagados, error } = await sb.from('estudantes').delete().eq('id', a.id).select('id');
    if (error) return aviso(traduzErro(error), true);
    if (!apagados?.length) return aviso('Não foi possível excluir. Falta liberar a exclusão no banco (SQL).', true);
    aviso(`${a.nome} excluído.`);
    location.hash = '#alunos';
  });

  $('#telefone').oninput = (ev) => {
    const v = ev.target.value.replace(/\D/g, '').slice(0, 11);
    ev.target.value = v.length > 6 ? `(${v.slice(0, 2)}) ${v.slice(2, v.length - 4)}-${v.slice(-4)}`
      : v.length > 2 ? `(${v.slice(0, 2)}) ${v.slice(2)}` : v;
  };
  $('#cep').oninput = (ev) => {
    const v = ev.target.value.replace(/\D/g, '').slice(0, 8);
    ev.target.value = v.length > 5 ? `${v.slice(0, 5)}-${v.slice(5)}` : v;
  };

  $('#form').onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = ev.submitter; btn.disabled = true;
    try {
      const dados = {};
      ['nome', 'dig_ra', 'serie', 'responsavel', 'telefone', 'mae', 'pai', 'endereco', 'bairro', 'cep'].forEach((k) => { dados[k] = $('#' + k).value.trim(); });
      dados.ra = normalizarRA($('#ra').value);
      dados.data_nascimento = $('#data_nascimento').value || null;
      if (!dados.ra) throw new Error('Informe o RA (só números).');
      if (!novo) dados.ativo = $('#ativo').checked;
      let res;
      if (novo) {
        res = await sb.from('estudantes').insert({ ...dados, escola_id: estado.perfil.escola_id, ativo: true }).select('id').single();
      } else {
        res = await sb.from('estudantes').update(dados).eq('id', a.id).select('id').single();
      }
      if (res.error) {
        if (res.error.code === '23505') throw new Error(`Já existe um estudante com o RA ${dados.ra}.`);
        throw res.error;
      }
      aviso(novo ? 'Estudante cadastrado.' : 'Dados atualizados.');
      location.hash = '#aluno/' + res.data.id;
    } catch (e) {
      aviso(traduzErro(e), true);
    } finally { btn.disabled = false; }
  };
}

// ------------------------------------------------------------------ ofícios
const numeroOficio = (o) => `${String(o.numero).padStart(3, '0')}/${o.ano}`;

// Aceita "45", "045/2026", "45/26", "045-2026". Sem ano, usa o ano atual.
function lerNumeroOficio(texto, anoAtual = new Date().getFullYear()) {
  const m = String(texto || '').trim().match(/^(\d{1,5})\s*(?:[\/\-.]\s*(\d{2}|\d{4}))?$/);
  if (!m) return null;
  const numero = Number(m[1]);
  let ano = m[2] ? Number(m[2]) : anoAtual;
  if (ano < 100) ano += 2000;
  if (numero < 1 || ano < 2000 || ano > 2100) return null;
  return { numero, ano };
}

async function logoDaEscola(escola) {
  if (!escola.logo_path) return null;
  try {
    const { data } = await sb.storage.from('logos').download(escola.logo_path);
    if (!data) return null;
    const dataUrl = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(data); });
    return { dataUrl, formato: data.type === 'image/png' ? 'PNG' : 'JPEG' };
  } catch (_) { return null; }
}

function dadosDocumento(oficio) {
  return {
    numero: numeroOficio(oficio),
    data: oficio.emitido_em,
    conselho: oficio.conselho,
    escola: oficio.dados.escola,
    aluno: oficio.dados.aluno,
    f: oficio.dados.f,
  };
}

async function baixarOficio(oficio, tipo, botao) {
  const txt = botao?.textContent;
  if (botao) { botao.disabled = true; botao.textContent = 'Gerando…'; }
  try {
    const d = dadosDocumento(oficio);
    d.logo = await logoDaEscola(estado.escola);
    const blob = tipo === 'pdf' ? await gerarPDF(d) : await gerarWord(d);
    baixar(blob, nomeArquivo(d, tipo === 'pdf' ? 'pdf' : 'docx'));
  } catch (e) {
    aviso(traduzErro(e), true);
  } finally { if (botao) { botao.disabled = false; botao.textContent = txt; } }
}

async function telaOficios() {
  telaCabecalho('Ofícios', true);
  const { data, error } = await sb.from('oficios')
    .select('id,ano,numero,conselho,dados,emitido_em,estudante_id')
    .order('emitido_em', { ascending: false }).limit(200);
  if (error) throw error;
  $tela.innerHTML = `
    <a class="botao" href="#oficio-novo" style="margin:0 0 14px">➕ Novo ofício</a>
    <div class="cartao"><h2>Ofícios emitidos (${data.length})</h2>
      ${data.length ? `<ul class="lista">${data.map((o, i) => `<li>
        <div class="linha"><strong>Nº ${numeroOficio(o)}</strong><span class="detalhe">${new Date(o.emitido_em).toLocaleDateString('pt-BR')}</span></div>
        <div class="nome" style="margin-top:4px"><a href="#aluno/${o.estudante_id}">${esc(o.dados.aluno?.nome)}</a></div>
        <div class="detalhe">${esc(o.conselho)}</div>
        <div class="duas" style="margin-top:8px">
          <button class="botao secundario" style="margin:0;padding:10px" data-i="${i}" data-tipo="pdf">📄 PDF</button>
          <button class="botao secundario" style="margin:0;padding:10px" data-i="${i}" data-tipo="word">📄 Word</button></div>
        ${souAdmin() ? `<button class="link" data-excluir="${i}" style="font-size:.85rem;color:var(--vermelho)">🗑️ Excluir ofício</button>` : ''}
      </li>`).join('')}</ul>` : '<p class="suave">Nenhum ofício emitido ainda.</p>'}
    </div>`;
  $tela.querySelectorAll('[data-tipo]').forEach((b) => { b.onclick = () => baixarOficio(data[b.dataset.i], b.dataset.tipo, b); });
  $tela.querySelectorAll('[data-excluir]').forEach((b) => {
    b.onclick = async () => {
      const o = data[b.dataset.excluir];
      if (!confirm(`Excluir o ofício Nº ${numeroOficio(o)} de ${o.dados.aluno?.nome || ''}? Não dá para desfazer.`)) return;
      const { data: apagados, error } = await sb.from('oficios').delete().eq('id', o.id).select('id');
      if (error) return aviso(traduzErro(error), true);
      if (!apagados?.length) return aviso('Não foi possível excluir. Falta liberar a exclusão no banco (SQL).', true);
      aviso(`Ofício Nº ${numeroOficio(o)} excluído.`);
      telaOficios();
    };
  });
}

async function telaOficioNovo(idAluno) {
  telaCabecalho('Novo ofício', true);
  let aluno = null;
  if (idAluno) {
    const { data } = await sb.from('estudantes').select('*').eq('id', idAluno).maybeSingle();
    aluno = data;
  }
  const e = estado.escola;
  const caixa = (id, rot) => `<label class="caixa" style="margin-top:8px"><input type="checkbox" id="${id}"> ${esc(rot)}</label>`;
  const texto = (id, rot, ph = '') => `<label>${rot}<input id="${id}" placeholder="${esc(ph)}"></label>`;
  const area = (id, rot) => `<label>${rot}<textarea id="${id}" rows="2"></textarea></label>`;
  $tela.innerHTML = `
    <div class="cartao">
      <h2>1. Estudante</h2>
      <div id="escolhido"></div>
      <div id="buscaBox"><label>Buscar por nome ou RA<input id="busca" type="search" autocomplete="off"></label>
        <ul class="lista" id="sugestoes"></ul></div>
    </div>
    <form id="form">
      <div class="cartao">
        <h2>2. Número, destino e motivo</h2>
        <label>Nº do ofício *<input id="numOficio" required placeholder="Ex.: 045/2026" autocomplete="off"></label>
        <p class="suave">Confira com a numeração da secretaria. A sugestão é o próximo número depois do último ofício emitido pelo app.</p>
        <label>Conselho Tutelar<select id="conselho">${CONSELHOS.map((c) => `<option ${c === e.conselho_padrao ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        ${caixa('evasao', 'Evasão escolar')}
        ${caixa('faltas', 'Reiteração de faltas injustificadas')}
      </div>
      <div class="cartao">
        <h2>3. Situação educacional</h2>
        ${caixa('infantil', 'Infantil')}${caixa('fundamental', 'Fundamental')}${caixa('medio', 'Médio')}
        ${texto('serie', 'Série / ano')}
        ${texto('quantidadeFaltas', 'Quantidade total de faltas')}
        ${texto('datasFaltas', 'Datas das faltas', 'Ex.: 10/05, 12/05')}
        ${area('observacoesAluno', 'Observações sobre a vida escolar')}
      </div>
      <div class="cartao">
        <h2>4. Providências e diagnóstico</h2>
        ${PROVIDENCIAS.map(([k, rot]) => caixa(k, rot)).join('')}
        ${area('situacaoFamiliar', 'Situação sociofamiliar e vulnerabilidades')}
        ${area('motivosFaltas', 'Motivos alegados pelos responsáveis')}
        ${area('encaminhamentos', 'Encaminhamentos internos ou para a rede')}
        ${texto('retornoAluno', 'Data de retorno do aluno', 'dd/mm/aaaa')}
        ${texto('dataConselho', 'Data de encaminhamento ao Conselho', 'dd/mm/aaaa')}
        ${texto('outrosOrgaos', 'Data de encaminhamento a outros órgãos', 'dd/mm/aaaa')}
      </div>
      ${!e.diretor || !e.cabecalho ? `<div class="cartao"><p class="suave">⚠️ Cabeçalho ou diretor(a) da escola não preenchidos.
        ${souAdmin() ? 'Complete em <a href="#escola">Dados da escola</a>.' : 'Peça ao administrador para completar.'}</p></div>` : ''}
      <button class="botao" type="submit">💾 Emitir ofício e baixar PDF</button>
      <p class="suave" style="text-align:center;margin-top:8px">O Word fica disponível na lista de ofícios.</p>
    </form>`;

  const anoAtual = new Date().getFullYear();
  const { data: ultimo } = await sb.from('oficios').select('numero').eq('ano', anoAtual).order('numero', { ascending: false }).limit(1);
  $('#numOficio').value = `${String((ultimo?.[0]?.numero || 0) + 1).padStart(3, '0')}/${anoAtual}`;

  const escolher = async (a) => {
    aluno = a;
    $('#buscaBox').hidden = true;
    $('#escolhido').innerHTML = `<div class="linha"><div><div class="nome">${esc(a.nome)}</div>
      <div class="detalhe">RA ${esc(a.ra)}${a.dig_ra ? '-' + esc(a.dig_ra) : ''} · ${esc(a.serie || '')}</div></div>
      <button class="link" id="trocar">Trocar</button></div>`;
    $('#trocar').onclick = () => { aluno = null; $('#escolhido').innerHTML = ''; $('#buscaBox').hidden = false; };
    $('#serie').value = a.serie || '';
    const { data: ocs } = await sb.from('ocorrencias').select('tipo,observacao,ocorrido_em').eq('estudante_id', a.id)
      .in('tipo', ['Contato Inicial', '1ª Notificação', '2ª Notificação']).order('ocorrido_em');
    if (ocs?.length && !$('#encaminhamentos').value) {
      $('#encaminhamentos').value = ocs.map((o) => `${new Date(o.ocorrido_em).toLocaleDateString('pt-BR')} - ${o.tipo}${o.observacao ? ': ' + o.observacao : ''}`).join('\n');
    }
  };
  let t;
  $('#busca').oninput = () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      const termo = limparBusca($('#busca').value);
      if (termo.length < 2) { $('#sugestoes').innerHTML = ''; return; }
      const { data } = await sb.from('estudantes').select('*').or(`nome.ilike.%${termo}%,ra.ilike.%${termo}%`).order('nome').limit(8);
      $('#sugestoes').innerHTML = (data || []).map((a, i) => `<li><button type="button" class="item" data-i="${i}"><div class="nome">${esc(a.nome)}</div>
        <div class="detalhe">RA ${esc(a.ra)} · ${esc(a.serie || '')}</div></button></li>`).join('') || '<li class="suave">Nenhum estudante encontrado.</li>';
      $tela.querySelectorAll('#sugestoes button.item').forEach((b) => { b.onclick = () => escolher(data[b.dataset.i]); });
    }, 250);
  };
  if (aluno) await escolher(aluno);

  $('#form').onsubmit = async (ev) => {
    ev.preventDefault();
    if (!aluno) { aviso('Escolha o estudante.', true); return; }
    if (!confirm(`Emitir o ofício Nº ${$('#numOficio').value.trim()}?`)) return;
    const btn = ev.submitter; btn.disabled = true; btn.textContent = 'Emitindo…';
    try {
      const f = {};
      ['evasao', 'faltas', 'infantil', 'fundamental', 'medio', ...PROVIDENCIAS.map(([k]) => k)].forEach((k) => { f[k] = $('#' + k).checked; });
      ['serie', 'quantidadeFaltas', 'datasFaltas', 'observacoesAluno', 'situacaoFamiliar', 'motivosFaltas', 'encaminhamentos',
        'retornoAluno', 'dataConselho', 'outrosOrgaos'].forEach((k) => { f[k] = $('#' + k).value.trim(); });
      const lido = lerNumeroOficio($('#numOficio').value);
      if (!lido) throw new Error('Número do ofício inválido. Use o formato 045/2026.');
      const { numero, ano } = lido;
      const dados = {
        f,
        aluno: {
          nome: aluno.nome, ra: aluno.ra, dig_ra: aluno.dig_ra, data_nascimento: dataBR(aluno.data_nascimento),
          mae: aluno.mae, pai: aluno.pai, responsavel: aluno.responsavel, endereco: aluno.endereco,
          bairro: aluno.bairro, cep: aluno.cep, telefone: aluno.telefone,
        },
        escola: { nome: e.nome, cabecalho: e.cabecalho, bairro: e.bairro, cep: e.cep, telefone: e.telefone, email: e.email, diretor: e.diretor },
      };
      const { data: oficio, error: e2 } = await sb.from('oficios').insert({
        escola_id: estado.perfil.escola_id, estudante_id: aluno.id, ano, numero,
        conselho: $('#conselho').value, dados, emitido_por: estado.usuario.id,
      }).select().single();
      if (e2) {
        if (e2.code === '23505') throw new Error(`Já existe um ofício Nº ${String(numero).padStart(3, '0')}/${ano} no app. Confira o número.`);
        throw e2;
      }
      aviso(`Ofício Nº ${numeroOficio(oficio)} emitido.`);
      await baixarOficio(oficio, 'pdf');
      location.hash = '#oficios';
    } catch (err) {
      aviso(traduzErro(err), true);
      btn.disabled = false; btn.textContent = '💾 Emitir ofício e baixar PDF';
    }
  };
}

// ------------------------------------------------------------------ backup (só administrador)
async function buscarTudo(tabela, colunas = '*', ordem = 'criado_em') {
  const todos = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await sb.from(tabela).select(colunas).order(ordem).range(de, de + 999);
    if (error) throw error;
    todos.push(...data);
    if (data.length < 1000) return todos;
  }
}

// ------------------------------------------------------------------ tutoria (gestores)
async function dadosTutoria() {
  const [professores, alunos, tutorias, registros] = await Promise.all([
    buscarTudo('professores', 'id,nome,disciplina,perfil_id', 'nome'),
    buscarTudo('estudantes', 'id,nome,ra,dig_ra,serie,ativo', 'nome'),
    buscarTudo('tutorias', 'estudante_id,professor_id', 'estudante_id'),
    buscarTudo('registros_tutoria', 'estudante_id,autor_id,data,horario,tipos'),
  ]);
  const atendimentos = contarAtendimentos(registros);
  return { professores, alunos, atendimentos, registros, ...agruparTutorias(professores, alunos, tutorias) };
}

const raCompleto = (a) => `${a.ra || ''}${a.dig_ra ? '-' + a.dig_ra : ''}`;
const qtdAlunos = (n) => (n === 1 ? '1 aluno' : `${n} alunos`);
const qtdAtendimentos = (n) => (n === 1 ? '1 atendimento' : `${n || 0} atendimentos`);

async function telaTutoria(idProfessor) {
  if (!souGestor()) { location.hash = '#inicio'; return; }
  if (idProfessor) return telaTutor(idProfessor);
  telaCabecalho('Tutoria', true);
  const [{ professores, alunos, grupos, semTutor, atendimentos, registros }, { data: agenda, error }, nomes] = await Promise.all([
    dadosTutoria(), sb.rpc('agenda_tutoria'), carregarNomes()]);
  if (error) throw error;
  const segunda = segundaDaSemana(agoraLocal().slice(0, 10));
  const nestaSemana = registros.filter((x) => x.data >= segunda && x.data <= somarDias(segunda, 6)).length;
  const aluno = new Map(alunos.map((a) => [a.id, a]));
  const ultimos = registros.sort((a, b) => (b.data + b.horario).localeCompare(a.data + a.horario)).slice(0, 5);
  const semConta = professores.filter((p) => grupos.get(p.id).length && !p.perfil_id);
  const totalDo = (p) => grupos.get(p.id).reduce((n, a) => n + (atendimentos.get(a.id) || 0), 0);
  $tela.innerHTML = `
    <div class="cartao">
      <div class="numeros">
        <div><strong>${professores.length}</strong><span>professores</span></div>
        <div><strong>${[...grupos.values()].reduce((s, g) => s + g.length, 0)}</strong><span>com tutor</span></div>
        <div><strong>${semTutor.length}</strong><span>sem tutor</span></div>
        <div><strong>${nestaSemana}</strong><span>atendimentos nesta semana</span></div>
        <div><strong>${registros.length}</strong><span>atendimentos no total</span></div>
        <div><strong>${agenda.length}</strong><span>encontros agendados</span></div>
      </div>
      <a class="botao${professores.length ? ' secundario' : ''}" href="#professores">📥 ${professores.length ? 'Adicionar professores' : 'Subir a planilha de professores'}</a>
      ${professores.length ? `<a class="botao secundario" href="#resumo-tutoria/${segunda}">📊 Atendimentos por aluno na semana</a>
      <a class="botao secundario" href="#lista-tutorados">🖨️ Listas para imprimir: tutorados e sem tutor</a>` : ''}
    </div>
    <div class="cartao"><h2>Últimos atendimentos</h2>
      ${ultimos.length ? `<ul class="lista">${ultimos.map((x) => `<li><a class="bloco" href="#tutoria-aluno/${x.estudante_id}">
        <div class="linha"><span class="nome">${esc(aluno.get(x.estudante_id)?.nome)}</span><span class="detalhe">${dataBR(x.data)} às ${esc(x.horario.slice(0, 5))}</span></div>
        <div class="detalhe">${esc(x.tipos.join(', '))} · por ${esc(nomes[x.autor_id]?.nome || 'Sem nome')}</div></a></li>`).join('')}</ul>
        <p class="suave">Toque no atendimento para ler a ficha.</p>` : '<p class="suave">Nenhum atendimento registrado ainda.</p>'}</div>
    <div id="agenda"></div>
    ${semConta.length ? `<div class="cartao alerta"><h2>Falta ligar a conta</h2>
      <p>${semConta.map((p) => `<a href="#tutoria/${p.id}">${esc(p.nome)}</a>`).join(', ')} ${semConta.length === 1 ? 'tem' : 'têm'} alunos, mas ainda sem conta ligada.
      Sem ela, o professor não vê os tutorados, a agenda nem as fichas.</p></div>` : ''}
    <div class="cartao">
      <h2>Professores</h2>
      ${professores.length ? `<p class="suave">Toque em um professor para ver e escolher os tutorados dele.</p>
      <ul class="lista">${professores.map((p) => `<li><button class="item" data-id="${p.id}"><div class="linha">
        <div><div class="nome">${esc(p.nome)}</div><div class="detalhe">${p.disciplina ? esc(p.disciplina) + ' · ' : ''}${qtdAtendimentos(totalDo(p))}</div></div>
        <span class="etiqueta ${grupos.get(p.id).length ? 'verde' : ''}">${qtdAlunos(grupos.get(p.id).length)}</span></div></button></li>`).join('')}</ul>`
      : '<p class="suave">Nenhum professor na lista ainda.</p>'}
    </div>
    <div id="push"></div>`;
  cartaoAgenda({ comTutor: true, maximo: 5 });
  cartaoPush(PUSH_GESTOR);
  $tela.querySelectorAll('button.item').forEach((b) => { b.onclick = () => { location.hash = '#tutoria/' + b.dataset.id; }; });
}

async function telaTutor(id) {
  telaCabecalho('Tutoria', true);
  const { professores, alunos, tutorDe, grupos, atendimentos } = await dadosTutoria();
  const prof = professores.find((p) => p.id === id);
  if (!prof) { location.hash = '#tutoria'; return; }
  const nomeProf = Object.fromEntries(professores.map((p) => [p.id, p.nome]));
  const meus = grupos.get(id);
  const outros = alunos.filter((a) => a.ativo && tutorDe.get(a.id) !== id);
  const { turmas } = opcoesFiltros(outros);
  const marcados = new Set();
  estado.nomes = null; // a conta do professor pode ter sido criada agora há pouco
  const contas = Object.values(await carregarNomes()).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const usadas = new Set(professores.filter((p) => p.id !== id).map((p) => p.perfil_id));
  $tela.innerHTML = `
    <div class="cartao">
      <h2>${esc(prof.nome)}</h2>
      ${prof.disciplina ? `<p class="suave">${esc(prof.disciplina)}</p>` : ''}
      <p style="margin-top:8px"><strong>${qtdAlunos(meus.length)}</strong> na tutoria · ${qtdAtendimentos(meus.reduce((n, a) => n + (atendimentos.get(a.id) || 0), 0))}</p>
      ${meus.length ? `<ul class="lista">${meus.map((a) => `<li class="linha"><div><div class="nome"><a href="#tutoria-aluno/${a.id}">${esc(a.nome)}</a></div>
        <div class="detalhe">${esc(a.serie || 'sem série')} · ${qtdAtendimentos(atendimentos.get(a.id))}</div></div>
        <button class="link" data-tirar="${a.id}" aria-label="Tirar ${esc(a.nome)} da tutoria">Tirar</button></li>`).join('')}</ul>
      <a class="botao secundario" href="#lista-tutorados/${id}">🖨️ Ver e imprimir a lista</a>` : ''}
    </div>
    <div id="agenda"></div>
    <details class="cartao ${meus.length && !prof.perfil_id ? 'alerta' : ''}" ${prof.perfil_id ? '' : 'open'}>
      <summary><strong>Conta no app</strong></summary>
      <p class="suave">Escolha a conta com que o professor entra no app. Sem ela, ele não vê os tutorados, a agenda nem as fichas. Confira o nome antes de escolher.</p>
      ${contas.some((c) => c.papel === 'professor' && !usadas.has(c.id)) || prof.perfil_id ? '' : `<p class="suave" style="margin-top:8px">Não há conta de professor livre. ${souAdmin() ? 'Autorize o e-mail dele em <a href="#usuarios">Usuários</a>' : 'Peça ao administrador para autorizar o e-mail dele em Usuários'}. Depois ele entra em "Primeiro acesso" e a conta aparece aqui.</p>`}
      <label>Conta<select id="conta"><option value="">Sem conta ligada</option>${contas.filter((c) => !usadas.has(c.id)).map((c) =>
        `<option value="${c.id}" ${c.id === prof.perfil_id ? 'selected' : ''}>${esc(c.nome)} (${NOMES_PAPEL[c.papel] || esc(c.papel)})</option>`).join('')}</select></label>
    </details>
    <details class="cartao" ${meus.length ? '' : 'open'}>
      <summary><strong>➕ Escolher alunos</strong></summary>
      <label>Buscar por nome ou RA<input id="busca" type="search" autocomplete="off"></label>
      <label>Série / turma<select id="fTurma"><option value="">Todas</option>${turmas.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}</select></label>
      <label class="caixa" style="margin-top:12px"><input type="checkbox" id="soSem" checked> Só alunos sem tutor</label>
      <button class="link" id="todos" type="button"></button>
      <ul class="lista" id="lista"></ul>
      <button class="botao fixo" id="salvar" disabled></button>
    </details>
    <a class="botao secundario" href="#tutoria" style="margin-bottom:14px">Voltar aos professores</a>
    <button class="link" id="excluir" style="color:var(--vermelho)">Excluir este professor da lista</button>`;

  let visiveis = [];
  const atualizarBotoes = () => {
    $('#salvar').disabled = !marcados.size;
    $('#salvar').textContent = marcados.size ? `Colocar ${qtdAlunos(marcados.size)} na tutoria` : 'Marque os alunos acima';
    const todosMarcados = visiveis.length > 0 && visiveis.every((a) => marcados.has(a.id));
    $('#todos').hidden = !visiveis.length;
    $('#todos').textContent = todosMarcados ? 'Desmarcar todos da lista' : `Marcar todos da lista (${visiveis.length})`;
  };
  const listar = () => {
    visiveis = filtrarAlunos(outros, { termo: limparBusca($('#busca').value), turma: $('#fTurma').value })
      .filter((a) => !$('#soSem').checked || !nomeProf[tutorDe.get(a.id)]);
    $('#lista').innerHTML = visiveis.length ? visiveis.map((a) => {
      const tutor = nomeProf[tutorDe.get(a.id)];
      return `<li><label class="caixa"><input type="checkbox" value="${a.id}" ${marcados.has(a.id) ? 'checked' : ''}>
        <span><span class="nome">${esc(a.nome)}</span><br><span class="detalhe">${esc(a.serie || 'sem série')}${tutor ? ' · tutor atual: ' + esc(tutor) : ''}</span></span></label></li>`;
    }).join('') : '<li class="suave">Nenhum aluno com esses filtros.</li>';
    $tela.querySelectorAll('#lista input').forEach((c) => {
      c.onchange = () => { if (c.checked) marcados.add(c.value); else marcados.delete(c.value); atualizarBotoes(); };
    });
    atualizarBotoes();
  };
  let t;
  $('#busca').oninput = () => { clearTimeout(t); t = setTimeout(listar, 200); };
  $('#fTurma').onchange = listar;
  $('#soSem').onchange = listar;
  $('#todos').onclick = () => {
    const marcar = !visiveis.every((a) => marcados.has(a.id));
    visiveis.forEach((a) => { if (marcar) marcados.add(a.id); else marcados.delete(a.id); });
    listar();
  };
  $('#salvar').onclick = async () => {
    const ids = [...marcados];
    const trocam = ids.filter((i) => nomeProf[tutorDe.get(i)]).length;
    if (trocam && !confirm(`${qtdAlunos(trocam)} já ${trocam === 1 ? 'tem' : 'têm'} outro tutor. Passar para ${prof.nome}?`)) return;
    $('#salvar').disabled = true;
    const agora = new Date().toISOString();
    const { error } = await sb.from('tutorias').upsert(ids.map((estudante_id) => ({
      estudante_id, professor_id: id, escola_id: estado.perfil.escola_id, definido_por: estado.usuario.id, definido_em: agora,
    })), { onConflict: 'estudante_id' });
    if (error) { $('#salvar').disabled = false; return aviso(traduzErro(error), true); }
    aviso(`${qtdAlunos(ids.length)} na tutoria de ${prof.nome}.`);
    await telaTutor(id);
    window.scrollTo(0, 0);
  };
  $tela.querySelectorAll('[data-tirar]').forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      const { error } = await sb.from('tutorias').delete().eq('estudante_id', b.dataset.tirar).eq('professor_id', id);
      if (error) { b.disabled = false; return aviso(traduzErro(error), true); }
      aviso('Aluno retirado da tutoria.');
      telaTutor(id);
    };
  });
  $('#conta').onchange = async (ev) => {
    const { error } = await sb.from('professores').update({ perfil_id: ev.target.value || null }).eq('id', id);
    if (error) { ev.target.value = prof.perfil_id || ''; return aviso(traduzErro(error), true); }
    prof.perfil_id = ev.target.value || null;
    ev.target.closest('.cartao').classList.toggle('alerta', !!meus.length && !prof.perfil_id);
    aviso(prof.perfil_id ? 'Conta ligada ao professor.' : 'Conta desligada do professor.');
  };
  $('#excluir').onclick = async () => {
    if (!confirm(`Excluir ${prof.nome} da lista?${meus.length ? ` ${qtdAlunos(meus.length)} ${meus.length === 1 ? 'ficará' : 'ficarão'} sem tutor.` : ''}`)) return;
    const { error } = await sb.from('professores').delete().eq('id', id);
    if (error) return aviso(traduzErro(error), true);
    aviso('Professor excluído da lista.');
    location.hash = '#tutoria';
  };
  listar();
  cartaoAgenda({ idProfessor: id });
}

// Gestor: tutorados de cada professor e alunos sem tutor, para ver na tela e imprimir tudo ou uma lista só
async function telaListaTutorados(idLista) {
  if (!souGestor()) { location.hash = '#inicio'; return; }
  telaCabecalho('Lista de tutorados', true);
  $tela.innerHTML = '<p class="carregando">Carregando…</p>';
  const { professores, grupos, semTutor } = await dadosTutoria();
  const listas = professores.map((p) => ({ ...p, alunos: grupos.get(p.id) })).filter((p) => p.alunos.length);
  if (semTutor.length) {
    listas.push({ id: 'sem-tutor', nome: 'Alunos sem tutor', semTutor: true,
      alunos: semTutor.sort((a, b) => (a.serie || '~').localeCompare(b.serie || '~', 'pt-BR', { numeric: true }) || a.nome.localeCompare(b.nome, 'pt-BR')) });
  }
  if (!listas.length) { $tela.innerHTML = '<div class="cartao"><p>Nenhum estudante cadastrado ainda.</p></div>'; return; }
  $tela.innerHTML = `
    <div class="cartao">
      <label>Mostrar<select id="qual"><option value="">Todos</option>${listas.map((p) =>
        `<option value="${p.id}">${esc(p.nome)} (${p.alunos.length})</option>`).join('')}</select></label>
      <label class="caixa" id="cxFolha" style="margin-top:12px"><input type="checkbox" id="folha"> Uma folha para cada professor</label>
      <button class="botao" id="imprimir"></button>
    </div>
    <div id="previa"></div>`;
  const imprimir = async (btn, quais) => {
    const txt = btn.textContent;
    btn.disabled = true; btn.textContent = 'Gerando…';
    try {
      const blob = await gerarListaTutorados({
        escola: estado.escola, umaPorFolha: $('#folha').checked,
        listas: quais.map((p) => ({ ...p, alunos: p.alunos.map((a) => ({ ...a, ra: raCompleto(a) })) })),
      });
      const quem = quais.length > 1 ? 'Tutorados_todos' : (quais[0].semTutor ? '' : 'Tutorados_')
        + quais[0].nome.normalize('NFD').replace(/[^\w ]/g, '').trim().replace(/ +/g, '_');
      baixar(blob, `${quem}_${agoraLocal().slice(0, 10)}.pdf`);
    } catch (e) {
      aviso(traduzErro(e), true);
    } finally { btn.disabled = false; btn.textContent = txt; }
  };
  const mostrar = () => {
    const todos = !$('#qual').value;
    const quais = listas.filter((p) => todos || p.id === $('#qual').value);
    $('#cxFolha').hidden = !todos;
    $('#imprimir').textContent = todos ? '🖨️ Imprimir todos' : '🖨️ Imprimir esta lista';
    $('#imprimir').onclick = () => imprimir($('#imprimir'), quais);
    $('#previa').innerHTML = quais.map((p, n) => `<div class="cartao"><h2>${esc(p.nome)}</h2>
      <p class="suave">${p.disciplina ? esc(p.disciplina) + ' · ' : ''}${qtdAlunos(p.alunos.length)}</p>
      ${todos ? `<button class="link acao" data-imprimir="${n}">🖨️ Imprimir só esta lista</button>` : ''}
      <ul class="lista">${p.alunos.map((a, i) => `<li><div class="nome">${i + 1}. ${esc(a.nome)}</div>
        <div class="detalhe">${esc(a.serie || 'sem série')} · RA ${esc(raCompleto(a))}</div></li>`).join('')}</ul></div>`).join('');
    $tela.querySelectorAll('[data-imprimir]').forEach((b) => { b.onclick = () => imprimir(b, [quais[b.dataset.imprimir]]); });
  };
  $('#qual').value = listas.some((p) => p.id === idLista) ? idLista : '';
  $('#qual').onchange = mostrar;
  mostrar();
}

// Gestor: atendimentos de cada tutorado em uma semana (segunda a domingo), inclusive quem não teve nenhum
async function telaResumoTutoria(segunda) {
  if (!souGestor()) { location.hash = '#inicio'; return; }
  telaCabecalho('Atendimentos da semana', true);
  const atual = semanaAnterior(agoraLocal().slice(0, 10));
  const de = /^\d{4}-\d{2}-\d{2}$/.test(segunda || '') ? segunda : atual;
  const ate = somarDias(de, 6);
  const [{ professores, grupos }, { data: regs, error }] = await Promise.all([
    dadosTutoria(),
    sb.from('registros_tutoria').select('estudante_id').gte('data', de).lte('data', ate).limit(1000),
  ]);
  if (error) throw error;
  const feitos = contarAtendimentos(regs);
  const comAlunos = professores.filter((p) => grupos.get(p.id).length);
  const tutorados = comAlunos.flatMap((p) => grupos.get(p.id));
  const atendidos = tutorados.filter((a) => feitos.has(a.id)).length;
  $tela.innerHTML = `
    <div class="cartao">
      <h2>${dataBR(de)} a ${dataBR(ate)}</h2>
      <div class="numeros">
        <div><strong>${tutorados.reduce((n, a) => n + (feitos.get(a.id) || 0), 0)}</strong><span>atendimentos</span></div>
        <div><strong>${atendidos}</strong><span>alunos atendidos</span></div>
        <div><strong>${tutorados.length - atendidos}</strong><span>sem atendimento</span></div>
      </div>
      <div class="linha"><a class="link" href="#resumo-tutoria/${somarDias(de, -7)}">‹ Semana anterior</a>
        ${de <= atual ? `<a class="link" href="#resumo-tutoria/${somarDias(de, 7)}">Semana seguinte ›</a>` : ''}</div>
    </div>
    ${comAlunos.map((p) => `<div class="cartao"><h2>${esc(p.nome)}</h2><ul class="lista">${grupos.get(p.id).map((a) => `<li class="linha">
      <div><div class="nome"><a href="#tutoria-aluno/${a.id}">${esc(a.nome)}</a></div><div class="detalhe">${esc(a.serie || 'sem série')}</div></div>
      <span class="etiqueta ${feitos.has(a.id) ? 'verde' : 'vermelha'}">${qtdAtendimentos(feitos.get(a.id))}</span></li>`).join('')}</ul></div>`).join('')
    || '<div class="cartao"><p class="suave">Nenhum aluno tem tutor ainda.</p></div>'}
    <a class="botao secundario" href="#tutoria">Voltar à tutoria</a>`;
}

// Gestor: fichas de atendimento e próximos encontros de um aluno
async function telaTutoriaAluno(id) {
  if (!souGestor() || !id) { location.hash = '#inicio'; return; }
  telaCabecalho('Tutoria do aluno', true);
  const [{ data: a, error }, { data: regs, error: e2 }, { data: tutoria, error: e3 }] = await Promise.all([
    sb.from('estudantes').select('id,nome,ra,dig_ra,serie').eq('id', id).single(),
    sb.rpc('registros_do_aluno', { p_estudante: id }),
    sb.from('tutorias').select('professor_id,professores(nome)').eq('estudante_id', id).maybeSingle(),
  ]);
  if (error || e2 || e3) throw error || e2 || e3;
  $tela.innerHTML = `
    <div class="cartao"><h2>${esc(a.nome)}</h2>
      <p class="suave">RA ${esc(a.ra)}${a.dig_ra ? '-' + esc(a.dig_ra) : ''} · ${esc(a.serie || 'sem série')}</p>
      <p class="suave">🤝 Tutor: ${esc(tutoria?.professores?.nome || 'ainda não definido')}</p>
      <a class="botao secundario" href="#aluno/${a.id}">Ver a ficha completa do estudante</a></div>
    <div id="agenda"></div>
    <div class="cartao"><h2>${qtdAtendimentos(regs.length)}</h2>${listaRegistros(regs.map((r) => ({ ...r, meu: false })))}</div>
    <a class="botao secundario" href="#tutoria${tutoria ? '/' + tutoria.professor_id : ''}">Voltar</a>`;
  cartaoAgenda({ idAluno: id });
}

// ------------------------------------------------------------------ agenda de tutoria
// Mostra os próximos encontros em #agenda. Com "alunos", o tutor também agenda, remarca e cancela.
async function cartaoAgenda({ idAluno, idProfessor, comTutor, alunos, maximo = Infinity } = {}) {
  const box = $('#agenda');
  if (!box) return;
  const { data, error } = await sb.rpc('agenda_tutoria');
  if (error) return aviso(traduzErro(error), true);
  const lista = data.filter((g) => (!idAluno || g.estudante_id === idAluno) && (!idProfessor || g.professor_id === idProfessor)
    && (!alunos || alunos.some((a) => a.id === g.estudante_id)));
  const hoje = agoraLocal().slice(0, 10);
  const recarregar = () => cartaoAgenda({ idAluno, idProfessor, comTutor, alunos });
  const formulario = (g) => {
    box.innerHTML = `<form class="cartao" id="formAg"><h2>${g ? 'Remarcar tutoria' : 'Agendar tutoria'}</h2>
      ${g ? `<p>${esc(g.nome)}</p>` : `<label>Aluno<select id="agAluno" required>${alunos.length > 1 ? '<option value="">Escolha</option>' : ''}${alunos.map((a) =>
        `<option value="${a.id}">${esc(a.nome)}${a.serie ? ' · ' + esc(a.serie) : ''}</option>`).join('')}</select></label>`}
      <div class="duas"><label>Data<input type="date" id="agData" min="${hoje}" value="${esc(g && g.data >= hoje ? g.data : '')}" required></label>
        <label>Horário<input type="time" id="agHora" value="${esc(g?.horario.slice(0, 5))}" required></label></div>
      <label>Observação (opcional)<input id="agObs" value="${esc(g?.observacao)}" autocomplete="off"></label>
      <button class="botao" type="submit">📅 ${g ? 'Remarcar' : 'Agendar'}</button>
      <button class="botao secundario" type="button" id="agVoltar">Cancelar</button></form>`;
    $('#agVoltar').onclick = recarregar;
    $('#formAg').onsubmit = async (ev) => {
      ev.preventDefault();
      const btn = ev.submitter; btn.disabled = true;
      const dados = { data: $('#agData').value, horario: $('#agHora').value, observacao: $('#agObs').value.trim() || null };
      const { error: e } = g
        ? await sb.from('agendamentos_tutoria').update(dados).eq('id', g.id).select('id').single()
        : await agendar($('#agAluno').value, dados);
      if (e) { btn.disabled = false; return aviso(traduzErro(e), true); }
      aviso(g ? 'Tutoria remarcada.' : 'Tutoria agendada.');
      recarregar();
    };
  };
  box.innerHTML = `<div class="cartao"><h2>Próximos encontros (${lista.length})</h2>
    ${alunos ? '<button class="botao" id="novoAg" style="margin:0 0 8px">📅 Agendar tutoria</button>' : ''}
    ${lista.length ? `<ul class="lista">${lista.slice(0, maximo).map((g) => `<li>
      <div class="linha"><span class="nome">${dataBR(g.data)} às ${esc(g.horario.slice(0, 5))}</span>
        ${g.data < hoje ? '<span class="etiqueta vermelha">sem ficha</span>' : g.data === hoje ? '<span class="etiqueta verde">hoje</span>' : ''}</div>
      ${idAluno ? '' : `<div>${esc(g.nome)} <span class="detalhe">· ${esc(g.serie || 'sem série')}</span></div>`}
      ${comTutor ? `<div class="detalhe">Tutor: ${esc(g.professor)}</div>` : ''}
      ${g.observacao ? `<div class="detalhe texto-livre">${esc(g.observacao)}</div>` : ''}
      ${alunos ? `<button class="link acao" data-ag="ficha" data-id="${g.id}">Preencher a ficha</button>
        <button class="link acao" data-ag="remarcar" data-id="${g.id}">Remarcar</button>
        <button class="link acao" data-ag="cancelar" data-id="${g.id}">Cancelar</button>` : ''}</li>`).join('')}</ul>
      ${lista.length > maximo ? `<p class="suave">E mais ${lista.length - maximo}. Abra o professor para ver todos os dele.</p>` : ''}`
    : '<p class="suave">Nenhum encontro agendado.</p>'}</div>`;
  $('#novoAg')?.addEventListener('click', () => formulario());
  box.querySelectorAll('[data-ag]').forEach((b) => {
    const g = lista.find((x) => x.id === b.dataset.id);
    b.onclick = async () => {
      if (b.dataset.ag === 'remarcar') return formulario(g);
      if (b.dataset.ag === 'ficha') {
        estado.fichaDoEncontro = g;
        if (idAluno) return cartaoRegistros(idAluno);
        location.hash = '#tutorados/' + g.estudante_id;
        return;
      }
      if (!confirm(`Cancelar a tutoria de ${g.nome} em ${dataBR(g.data)}?`)) return;
      const { error: e } = await sb.from('agendamentos_tutoria').delete().eq('id', g.id);
      if (e) return aviso(traduzErro(e), true);
      aviso('Agendamento cancelado.');
      recarregar();
    };
  });
}

const agendar = (estudante_id, dados) => sb.from('agendamentos_tutoria')
  .insert({ ...dados, estudante_id, escola_id: estado.perfil.escola_id, autor_id: estado.usuario.id });

// ------------------------------------------------------------------ registros de tutoria
function listaRegistros(regs) {
  if (!regs.length) return '<p class="suave">Nenhum registro de tutoria ainda.</p>';
  const parte = (rotulo, v) => (v ? `<div style="margin-top:4px"><span class="detalhe">${rotulo}:</span> <span class="texto-livre">${esc(v)}</span></div>` : '');
  return `<ul class="lista">${regs.map((r) => `<li>
    <div class="linha"><span class="nome">${esc(r.tipos.join(', '))}</span><span class="detalhe">${dataBR(r.data)} às ${esc(r.horario.slice(0, 5))}</span></div>
    ${r.com_responsavel ? '<span class="etiqueta">Com o responsável</span>' : ''}
    ${parte('Assunto tratado', r.assunto)}${parte('Orientações/Encaminhamentos', r.orientacoes)}
    <div class="detalhe" style="margin-top:4px">Registrado por ${esc(r.autor)}</div>
    ${r.meu ? `<button class="link" data-reg-editar="${r.id}" style="font-size:.85rem;padding:4px 12px 4px 0">Editar</button>
      <button class="link" data-reg-apagar="${r.id}" style="font-size:.85rem;padding:4px 0">Apagar</button>` : ''}</li>`).join('')}</ul>`;
}

// Formulário e lista do tutor, dentro da tela do tutorado
async function cartaoRegistros(idAluno) {
  const { data: regs, error } = await sb.rpc('registros_do_aluno', { p_estudante: idAluno });
  if (error) throw error;
  const box = $('#registros');
  if (!box) return;
  const formulario = (r, encontro) => {
    box.innerHTML = `<form class="cartao" id="formReg"><h2>${r ? 'Editar registro' : 'Novo registro de tutoria'}</h2>
      <p class="suave">Só você e a gestão veem este registro.</p>
      <label class="caixa" style="margin-top:12px"><input type="checkbox" id="rResp" ${r?.com_responsavel ? 'checked' : ''}> Atendimento com o responsável</label>
      <div class="duas"><label>Data<input type="date" id="rData" value="${esc(r?.data || encontro?.data || agoraLocal().slice(0, 10))}" required></label>
        <label>Horário<input type="time" id="rHora" value="${esc((r?.horario || encontro?.horario || agoraLocal().slice(11)).slice(0, 5))}" required></label></div>
      <p class="suave" style="margin-top:12px">Tutoria (pode marcar mais de uma)</p>
      <div class="chips">${TIPOS_TUTORIA.map((t) => `<label class="chip"><input type="checkbox" name="rTipo" value="${t}" ${r?.tipos.includes(t) ? 'checked' : ''}> ${t}</label>`).join('')}</div>
      <label>Assunto tratado<textarea id="rAssunto" rows="4" required>${esc(r?.assunto)}</textarea></label>
      <label>Orientações/Encaminhamentos do tutor<textarea id="rOrient" rows="3">${esc(r?.orientacoes)}</textarea></label>
      ${r ? '' : `<p class="suave" style="margin-top:12px">Agendar o retorno (opcional)</p>
      <div class="duas"><label>Data<input type="date" id="rRetData" min="${agoraLocal().slice(0, 10)}"></label>
        <label>Horário<input type="time" id="rRetHora"></label></div>`}
      <button class="botao" type="submit">💾 Salvar registro</button>
      <button class="botao secundario" type="button" id="rCancelar">Cancelar</button></form>`;
    $('#rCancelar').onclick = () => cartaoRegistros(idAluno);
    $('#formReg').onsubmit = async (ev) => {
      ev.preventDefault();
      const assunto = $('#rAssunto').value.trim();
      const tipos = [...box.querySelectorAll('[name=rTipo]:checked')].map((c) => c.value);
      if (!tipos.length) return aviso('Marque o tipo de tutoria.', true);
      if (!assunto) return aviso('Escreva o assunto tratado.', true);
      const btn = ev.submitter; btn.disabled = true;
      const dados = { data: $('#rData').value, horario: $('#rHora').value, com_responsavel: $('#rResp').checked, tipos, assunto,
        orientacoes: $('#rOrient').value.trim() || null };
      const retorno = { data: $('#rRetData')?.value, horario: $('#rRetHora')?.value };
      if (!retorno.data !== !retorno.horario) { btn.disabled = false; return aviso('Para agendar o retorno, preencha a data e o horário.', true); }
      const { error: e } = r
        ? await sb.from('registros_tutoria').update(dados).eq('id', r.id).select('id').single()
        : await sb.from('registros_tutoria').insert({ ...dados, agendamento_id: encontro?.id || null, estudante_id: idAluno, escola_id: estado.perfil.escola_id, autor_id: estado.usuario.id });
      if (e) { btn.disabled = false; return aviso(traduzErro(e), true); }
      const { error: e2 } = retorno.data ? await agendar(idAluno, retorno) : {};
      aviso(e2 ? 'Ficha salva, mas o retorno não foi agendado. Agende de novo em "Próximos encontros".' : 'Registro de tutoria salvo.', !!e2);
      cartaoRegistros(idAluno);
      cartaoAgenda({ idAluno, alunos: estado.tutorados });
    };
    box.scrollIntoView({ block: 'start' });
  };
  box.innerHTML = `<div class="cartao"><h2>Registros de tutoria (${regs.length})</h2>
    <button class="botao" id="novoReg" style="margin:0 0 8px">✍️ Novo registro</button>${listaRegistros(regs)}</div>`;
  $('#novoReg').onclick = () => formulario();
  const encontro = estado.fichaDoEncontro;
  estado.fichaDoEncontro = null;
  if (encontro?.estudante_id === idAluno) formulario(null, encontro);
  box.querySelectorAll('[data-reg-editar]').forEach((b) => { b.onclick = () => formulario(regs.find((r) => r.id === b.dataset.regEditar)); });
  box.querySelectorAll('[data-reg-apagar]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Apagar este registro de tutoria? Não dá para desfazer.')) return;
      const { error: e } = await sb.from('registros_tutoria').delete().eq('id', b.dataset.regApagar);
      if (e) return aviso(traduzErro(e), true);
      aviso('Registro apagado.');
      cartaoRegistros(idAluno);
    };
  });
}

// ------------------------------------------------------------------ meus tutorados e avisos (tutor)
// Últimas ocorrências dos tutorados. Na tela inicial, "maximo" mostra só as primeiras.
async function cartaoOcorrenciasTutorados(maximo) {
  const { data, error } = await sb.rpc('ocorrencias_dos_meus_tutorados', { limite: maximo ? maximo + 1 : 30 });
  if (error) throw error;
  const lista = maximo ? data.slice(0, maximo) : data;
  return `<div class="cartao"><h2>Ocorrências dos meus tutorados</h2>
    ${lista.length ? `<ul class="lista">${lista.map((o) => `<li><a class="bloco" href="#tutorados/${o.estudante_id}">
      <div class="linha"><span class="nome">${esc(o.nome)}</span>${o.novo ? '<span class="etiqueta vermelha">novo</span>' : ''}</div>
      <div>${esc(o.tipo)}</div>
      <div class="detalhe">${dataHora(o.ocorrido_em)} · por ${esc(o.autor)}</div>
      ${o.enviado_tutor_em ? '<div class="detalhe">🧭 Encaminhada para você</div>' : ''}
      ${o.encaminhado_em ? '<div class="detalhe" style="color:#22663f">✔️ Encaminhada pela gestão</div>' : ''}</a></li>`).join('')}</ul>
      ${maximo && data.length > maximo ? '<a class="link" href="#tutorados">Ver todas</a>' : ''}`
    : '<p class="suave">Nenhuma ocorrência registrada para os seus tutorados.</p>'}</div>`;
}

async function telaTutorados(id) {
  telaCabecalho('Meus tutorados', true);
  const { data, error } = await sb.rpc('meus_tutorados');
  if (error) throw error;
  if (!id) {
    const ocorrencias = data.length ? await cartaoOcorrenciasTutorados() : '';
    $tela.innerHTML = `<div class="cartao"><h2>${qtdAlunos(data.length)}</h2>
      ${data.length ? `<ul class="lista">${data.map((a) => `<li><button class="item" data-id="${a.id}"><div class="linha">
        <div><div class="nome">${esc(a.nome)}</div><div class="detalhe">${esc(a.serie || 'sem série')} · ${a.ocorrencias === 1 ? '1 ocorrência' : `${a.ocorrencias} ocorrências`}</div></div>
        ${a.novos ? `<span class="etiqueta vermelha">${a.novos} novo${a.novos > 1 ? 's' : ''}</span>` : ''}</div></button></li>`).join('')}</ul>`
      : `<p>Sua conta ainda não tem tutorados. A agenda e as fichas aparecem aqui depois que a gestão fizer duas coisas em <b>Tutoria</b>, no seu nome:</p>
        <p style="margin-top:8px">1. Escolher os seus alunos.<br>2. Em <b>Conta no app</b>, escolher a sua conta (${esc(estado.perfil.nome || estado.perfil.email)}).</p>`}</div>${ocorrencias}${data.length ? '<div id="agenda"></div><div id="push"></div>' : ''}`;
    cartaoPush();
    cartaoAgenda({ alunos: data });
    $tela.querySelectorAll('button.item').forEach((b) => { b.onclick = () => { location.hash = '#tutorados/' + b.dataset.id; }; });
    return;
  }
  const a = data.find((x) => x.id === id);
  if (!a) { aviso('Este aluno não está na sua tutoria.', true); location.hash = '#tutorados'; return; }
  const { data: ocs, error: e2 } = await sb.rpc('ocorrencias_do_tutorado', { p_estudante: id });
  if (e2) throw e2;
  $tela.innerHTML = `
    <div class="cartao"><h2>${esc(a.nome)}</h2>
      <p class="suave">RA ${esc(a.ra)}${a.dig_ra ? '-' + esc(a.dig_ra) : ''} · ${esc(a.serie || 'sem série')}</p></div>
    <div id="agenda"></div>
    <div id="registros"></div>
    <div class="cartao"><h2>Resumo</h2>${graficoBarras(contarPorTipo(ocs))}</div>
    <div class="cartao"><h2>Ocorrências (${ocs.length})</h2>
      ${ocs.length ? `<ul class="lista">${ocs.map((o) => `<li>
        <div class="linha"><span class="etiqueta">${esc(o.tipo)}</span><span class="detalhe">${dataHora(o.ocorrido_em)}</span></div>
        <div class="detalhe" style="margin-top:4px">Registrada por ${esc(o.autor)}${o.disciplina ? ' · ' + esc(o.disciplina) : ''}</div>
        ${o.observacao ? `<div style="margin-top:4px">${esc(o.observacao)}</div>` : ''}
        ${o.enviado_tutor_em ? `<div class="detalhe" style="margin-top:4px">🧭 Encaminhada para você em ${dataHora(o.enviado_tutor_em)}</div>` : ''}
        ${ehSala(o.tipo) ? (o.encaminhado_em ? `<div class="detalhe" style="margin-top:4px;color:#22663f">✔️ Encaminhada em ${dataHora(o.encaminhado_em)}${o.encaminhamento ? ': ' + esc(o.encaminhamento) : ''}</div>`
          : '<div class="detalhe" style="margin-top:4px">⏳ Aguardando a gestão</div>') : ''}</li>`).join('')}</ul>`
      : '<p class="suave">Nenhuma ocorrência registrada.</p>'}</div>
    <a class="botao secundario" href="#tutorados">Voltar aos tutorados</a>`;
  estado.tutorados = [a];
  await cartaoAgenda({ idAluno: id, alunos: estado.tutorados });
  await cartaoRegistros(id);
  if (a.novos) { await sb.rpc('marcar_avisos_lidos', { p_estudante: id }); atualizarSino(); }
}

const PUSH_TUTOR = 'Receba um aviso neste aparelho quando houver ocorrência de um tutorado seu, mesmo com o app fechado. O nome do aluno não aparece na notificação.';
const PUSH_GESTOR = 'Receba neste aparelho, toda segunda às 7h, o aviso com o resumo dos atendimentos da semana anterior.';

async function cartaoPush(convite = PUSH_TUTOR) {
  const box = $('#push');
  if (!box) return;
  if (!temPush()) {
    box.innerHTML = `<div class="cartao"><h2>Notificações no celular</h2><p class="suave">${ehIphone()
      ? 'No iPhone, primeiro instale o app: abra esta página no Safari, toque em Compartilhar e em "Adicionar à Tela de Início". Depois abra o app pelo ícone e volte aqui.'
      : 'Este navegador não recebe notificações. No Android, abra o app pelo Chrome.'}</p></div>`;
    return;
  }
  const ligado = await pushLigado();
  box.innerHTML = `<div class="cartao"><h2>Notificações no celular</h2>
    <p class="suave">${ligado ? 'As notificações estão ligadas neste aparelho, mesmo com o app fechado.' : convite}</p>
    <button class="botao ${ligado ? 'secundario' : ''}" id="btPush">${ligado ? 'Desligar neste aparelho' : 'Ligar neste aparelho'}</button></div>`;
  $('#btPush').onclick = async () => {
    $('#btPush').disabled = true;
    try {
      if (ligado) await desligarPush(sb); else await ligarPush(sb);
      aviso(ligado ? 'Notificações desligadas neste aparelho.' : 'Notificações ligadas neste aparelho.');
    } catch (e) { aviso(traduzErro(e), true); }
    cartaoPush(convite);
  };
}

async function telaAvisos() {
  telaCabecalho('Avisos', true);
  const { data, error } = await sb.rpc('meus_avisos');
  if (error) throw error;
  $tela.innerHTML = `<div class="cartao"><h2>Avisos dos meus tutorados</h2>
    ${data.length ? `<ul class="lista">${data.map((v) => `<li><button class="item" data-id="${v.estudante_id}">
      <div class="linha"><span class="etiqueta ${v.lido_em ? '' : 'vermelha'}">${{ encaminhada: 'Encaminhada pela gestão', atencao: 'Encaminhada para você' }[v.momento] || 'Nova ocorrência'}</span>
        <span class="detalhe">${dataHora(v.criado_em)}</span></div>
      <div class="nome" style="margin-top:6px">${esc(v.nome)} <span class="detalhe">· ${esc(v.serie || '')}</span></div>
      <div class="detalhe">${esc(v.tipo)}</div></button></li>`).join('')}</ul>
      ${data.some((v) => !v.lido_em) ? '<button class="botao secundario" id="lidos">Marcar todos como lidos</button>' : ''}`
    : '<p class="suave">Nenhum aviso por enquanto.</p>'}</div><div id="push"></div>`;
  cartaoPush();
  $tela.querySelectorAll('button.item').forEach((b) => { b.onclick = () => { location.hash = '#tutorados/' + b.dataset.id; }; });
  $('#lidos')?.addEventListener('click', async () => {
    const { error: e } = await sb.rpc('marcar_avisos_lidos');
    if (e) return aviso(traduzErro(e), true);
    atualizarSino(); telaAvisos();
  });
}

async function telaProfessores() {
  if (!souGestor()) { location.hash = '#inicio'; return; }
  telaCabecalho('Professores', true);
  $tela.innerHTML = `
    <div class="cartao">
      <h2>Subir planilha</h2>
      <p class="suave">Basta uma coluna com os nomes, com o título "Professor" ou "Nome". Se houver uma coluna "Disciplina", ela também é usada.
        Quem já está na lista não é duplicado, e ninguém é excluído.</p>
      <label>Arquivo (.xlsx, .xls ou .csv)<input type="file" id="arquivo" accept=".xlsx,.xls,.csv"></label>
    </div>
    <div id="previa"></div>
    <form class="cartao" id="form">
      <h2>Adicionar um professor</h2>
      <label>Nome completo<input id="nome" required minlength="3" autocomplete="off"></label>
      <label>Disciplina (opcional)<input id="disciplina" autocomplete="off"></label>
      <button class="botao secundario" type="submit">Adicionar</button>
    </form>
    <a class="botao secundario" href="#tutoria">Voltar à tutoria</a>`;

  // Separa quem tem disciplina, para uma planilha sem ela não apagar a que já estava salva
  const gravar = async (lista) => {
    for (const lote of [lista.filter((p) => p.disciplina), lista.filter((p) => !p.disciplina)]) {
      if (!lote.length) continue;
      const { error } = await sb.from('professores')
        .upsert(lote.map((p) => ({ ...p, escola_id: estado.perfil.escola_id })), { onConflict: 'escola_id,chave' });
      if (error) throw error;
    }
  };

  $('#arquivo').onchange = async (ev) => {
    const arq = ev.target.files[0];
    if (!arq) return;
    $('#previa').innerHTML = '<p class="carregando">Lendo a planilha…</p>';
    try {
      const { professores, erros } = lerProfessores(await lerArquivoPlanilha(arq));
      const salvos = new Set((await buscarTudo('professores', 'chave', 'nome')).map((p) => p.chave));
      const novos = professores.filter((p) => !salvos.has(p.chave)).length;
      $('#previa').innerHTML = `<div class="cartao"><h2>Confira antes de salvar</h2>
        <div class="numeros"><div><strong>${novos}</strong><span>novos</span></div>
          <div><strong>${professores.length - novos}</strong><span>já na lista</span></div>
          <div><strong>${erros.length}</strong><span>avisos</span></div></div>
        ${erros.length ? `<ul class="lista">${erros.map((e) => `<li class="detalhe">Linha ${e.linha}: ${esc(e.motivo)}</li>`).join('')}</ul>` : ''}
        ${professores.length ? `<ul class="lista">${professores.map((p) => `<li><div class="nome">${esc(p.nome)}</div>
          ${p.disciplina ? `<div class="detalhe">${esc(p.disciplina)}</div>` : ''}</li>`).join('')}</ul>
          <button class="botao" id="gravar">💾 Salvar ${professores.length} professor${professores.length > 1 ? 'es' : ''}</button>` : ''}</div>`;
      $('#gravar')?.addEventListener('click', async () => {
        $('#gravar').disabled = true;
        try {
          await gravar(professores);
          aviso('Lista de professores salva.');
          location.hash = '#tutoria';
        } catch (e) { $('#gravar').disabled = false; aviso(traduzErro(e), true); }
      });
    } catch (e) {
      $('#previa').innerHTML = '';
      aviso('Não consegui ler o arquivo: ' + traduzErro(e), true);
    }
  };

  $('#form').onsubmit = async (ev) => {
    ev.preventDefault();
    const { professores, erros } = lerProfessores([['Nome', 'Disciplina'], [$('#nome').value, $('#disciplina').value]]);
    if (!professores.length) return aviso(erros[0]?.motivo || 'Informe o nome.', true);
    const btn = ev.submitter; btn.disabled = true;
    try {
      await gravar(professores);
      aviso(`${professores[0].nome} está na lista.`);
      ev.target.reset();
      $('#nome').focus();
    } catch (e) { aviso(traduzErro(e), true); } finally { btn.disabled = false; }
  };
}

// ------------------------------------------------------------------ virada do ano (só administrador)
async function telaVirada() {
  if (!souAdmin()) { location.hash = '#inicio'; return; }
  telaCabecalho('Virada do ano', true);
  const alunos = await buscarTudo('estudantes', 'serie,ativo', 'nome');
  const contagem = {};
  alunos.filter((a) => a.ativo && a.serie).forEach((a) => { contagem[a.serie] = (contagem[a.serie] || 0) + 1; });
  const turmas = Object.keys(contagem).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
  const semTurma = alunos.filter((a) => a.ativo && !a.serie).length;
  const hoje = new Date();
  const anoSugerido = hoje.getMonth() < 6 ? hoje.getFullYear() - 1 : hoje.getFullYear();

  $tela.innerHTML = `
    <div class="cartao">
      <h2>Passar as turmas para o ano seguinte</h2>
      <p>Faça uma vez por ano, nas férias, antes de importar as listas novas. A turma antiga de cada aluno fica guardada na ficha, e as ocorrências não mudam.</p>
      <p class="suave" style="margin-top:8px">Confira cada linha. Desmarque "continua" nas turmas que saem da escola (ex.: 9º ano que formou): esses alunos ficam inativos, mas nada é apagado.
        Alunos que repetiram ou mudaram de letra você corrige depois, editando a ficha ou importando a lista nova da turma.</p>
      <label>Ano letivo que está terminando<input id="anoVirada" type="number" min="2020" max="2100" value="${anoSugerido}"></label>
      <p class="suave" style="margin-top:8px">💾 Recomendado: faça um <a href="#backup">backup</a> antes.</p>
    </div>
    <div class="cartao">
      <h2>Turmas (${turmas.length})</h2>
      ${turmas.length ? `<ul class="lista">${turmas.map((t, i) => {
        const prox = proximaTurma(t);
        return `<li data-i="${i}">
          <div class="nome">${esc(t)} <span class="detalhe">· ${contagem[t]} aluno${contagem[t] > 1 ? 's' : ''}</span></div>
          <label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" class="vContinua" ${prox ? 'checked' : ''} style="width:auto"> continua na escola</label>
          <label class="vNovaRot" ${prox ? '' : 'hidden'}>Vai para<input class="vNova" value="${esc(prox || t)}" autocomplete="off"></label>
          <p class="suave vSai" ${prox ? 'hidden' : ''}>Sai da escola: alunos ficam inativos.</p>
        </li>`;
      }).join('')}</ul>` : '<p class="suave">Nenhum aluno ativo com turma.</p>'}
      ${semTurma ? `<p class="suave" style="margin-top:8px">${semTurma} aluno(s) ativo(s) sem turma não serão alterados.</p>` : ''}
      ${turmas.length ? '<button class="botao" id="btVirar">🎓 Fazer a virada</button>' : ''}
    </div>`;

  $tela.querySelectorAll('li[data-i]').forEach((li) => {
    li.querySelector('.vContinua').onchange = (ev) => {
      li.querySelector('.vNovaRot').hidden = !ev.target.checked;
      li.querySelector('.vSai').hidden = ev.target.checked;
    };
  });
  const bt = $('#btVirar');
  if (!bt) return;
  bt.onclick = async () => {
    const ano = parseInt($('#anoVirada').value, 10);
    if (!ano) { aviso('Informe o ano letivo.', true); return; }
    const mapa = {};
    let prom = 0, sai = 0;
    for (const li of $tela.querySelectorAll('li[data-i]')) {
      const t = turmas[+li.dataset.i];
      const continua = li.querySelector('.vContinua').checked;
      const nova = li.querySelector('.vNova').value.trim();
      if (continua && !nova) { aviso(`Informe para qual turma vai a ${t}.`, true); return; }
      mapa[t] = continua ? nova : null;
      if (continua) prom += contagem[t]; else sai += contagem[t];
    }
    const resumo = Object.entries(mapa).map(([de, para]) => `${de} → ${para || 'sai (inativar)'}`).join('\n');
    if (!confirm(`Virada do ano letivo ${ano}:\n\n${resumo}\n\n${prom} aluno(s) mudam de turma e ${sai} ficam inativos. Confirma?`)) return;
    bt.disabled = true; bt.textContent = 'Fazendo a virada…';
    try {
      const { data, error } = await sb.rpc('virar_ano', { p_ano: ano, p_mapa: mapa });
      if (error) throw error;
      const r = data?.[0] || {};
      aviso(`Virada feita: ${r.promovidos ?? 0} aluno(s) mudaram de turma, ${r.inativados ?? 0} ficaram inativos.`);
      location.hash = '#alunos';
    } catch (e) {
      aviso(traduzErro(e), true);
      bt.disabled = false; bt.textContent = '🎓 Fazer a virada';
    }
  };
}

async function telaBackup() {
  if (!souAdmin()) { location.hash = '#inicio'; return; }
  telaCabecalho('Backup', true);
  const ultimo = localStorage.getItem(CHAVE_BACKUP);
  $tela.innerHTML = `
    <div class="cartao">
      <h2>Cópia de segurança</h2>
      <p>Baixa todos os dados da escola: estudantes, ocorrências, ofícios, dados da escola e usuários.</p>
      <p class="suave" style="margin-top:8px">Recomendado: uma vez por semana, guardando o arquivo num lugar seguro (pendrive ou drive da escola).
        O arquivo tem dados pessoais de alunos, então não compartilhe.</p>
      <p class="suave" style="margin-top:8px">${ultimo ? 'Último backup neste aparelho: ' + new Date(ultimo).toLocaleString('pt-BR') : 'Nenhum backup feito neste aparelho ainda.'}</p>
      <button class="botao" id="bkExcel">📊 Baixar backup em Excel (.xlsx)</button>
      <button class="botao secundario" id="bkJson">🗂️ Baixar backup completo (.json)</button>
      <p class="suave" style="margin-top:8px">O Excel é para consultar e imprimir. O JSON guarda tudo exatamente como está no banco, para restaurar se for preciso.</p>
    </div>`;

  const coletar = async () => {
    const [estudantes, ocorrencias, oficios, perfis, convites, professores, tutorias, registros_tutoria, agendamentos_tutoria] = await Promise.all([
      buscarTudo('estudantes'), buscarTudo('ocorrencias'), buscarTudo('oficios', '*', 'emitido_em'),
      buscarTudo('perfis'), buscarTudo('convites'), buscarTudo('professores'), buscarTudo('tutorias', '*', 'estudante_id'), buscarTudo('registros_tutoria'), buscarTudo('agendamentos_tutoria'),
    ]);
    return { gerado_em: new Date().toISOString(), versao: 1, escola: estado.escola, estudantes, ocorrencias, oficios, perfis, convites, professores, tutorias, registros_tutoria, agendamentos_tutoria };
  };
  const hoje = () => agoraLocal().slice(0, 10);
  const executar = (botao, fn) => async () => {
    const txt = botao.textContent; botao.disabled = true; botao.textContent = 'Preparando…';
    try {
      await fn();
      localStorage.setItem(CHAVE_BACKUP, new Date().toISOString());
    } catch (e) { aviso(traduzErro(e), true); } finally { botao.disabled = false; botao.textContent = txt; }
  };

  $('#bkJson').onclick = executar($('#bkJson'), async () => {
    const dados = await coletar();
    baixar(new Blob([JSON.stringify(dados, null, 1)], { type: 'application/json' }), `Backup_DiarioDaGestao_${hoje()}.json`);
  });

  $('#bkExcel').onclick = executar($('#bkExcel'), async () => {
    const d = await coletar();
    const porId = Object.fromEntries(d.estudantes.map((e) => [e.id, e]));
    const usuario = Object.fromEntries(d.perfis.map((p) => [p.id, p.nome || p.email]));
    const wb = XLSX.utils.book_new();
    const aba = (nome, linhas) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(linhas.length ? linhas : [{ '(vazio)': '' }]), nome);
    aba('Estudantes', d.estudantes.map((e) => ({
      Aluno: e.nome, RA: e.ra, 'Dig RA': e.dig_ra, Serie: e.serie, Responsavel: e.responsavel, Telefone: e.telefone,
      'Data Nascimento': dataBR(e.data_nascimento), Pai: e.pai, Mae: e.mae, Endereco: e.endereco, Bairro: e.bairro, CEP: e.cep,
      Ativo: e.ativo ? 'Sim' : 'Não',
    })));
    aba('Ocorrências', d.ocorrencias.map((o) => ({
      'Data/Hora': dataHora(o.ocorrido_em), Aluno: porId[o.estudante_id]?.nome, RA: porId[o.estudante_id]?.ra,
      Serie: porId[o.estudante_id]?.serie, Tipo: o.tipo, Observacao: o.observacao, 'Registrado por': usuario[o.registrado_por] || '',
    })));
    aba('Ofícios', d.oficios.map((o) => ({
      Numero: numeroOficio(o), 'Emitido em': dataHora(o.emitido_em), Aluno: o.dados?.aluno?.nome, RA: o.dados?.aluno?.ra,
      Conselho: o.conselho, Faltas: o.dados?.f?.quantidadeFaltas, 'Datas das faltas': o.dados?.f?.datasFaltas,
      'Situação sociofamiliar': o.dados?.f?.situacaoFamiliar, Encaminhamentos: o.dados?.f?.encaminhamentos,
      'Emitido por': usuario[o.emitido_por] || '',
    })));
    const tutor = Object.fromEntries(d.professores.map((p) => [p.id, p.nome]));
    aba('Tutoria', d.tutorias.map((t) => ({ Tutor: tutor[t.professor_id], Aluno: porId[t.estudante_id]?.nome, RA: porId[t.estudante_id]?.ra, Serie: porId[t.estudante_id]?.serie })));
    aba('Registros de tutoria', d.registros_tutoria.map((r) => ({ Data: dataBR(r.data), Aluno: porId[r.estudante_id]?.nome, RA: porId[r.estudante_id]?.ra,
      Horário: r.horario.slice(0, 5), 'Com responsável': r.com_responsavel ? 'Sim' : 'Não', Tutoria: r.tipos.join(', '), 'Assunto tratado': r.assunto,
      'Orientações/Encaminhamentos': r.orientacoes, 'Registrado por': usuario[r.autor_id] || '' })));
    aba('Professores', d.professores.map((p) => ({ Professor: p.nome, Disciplina: p.disciplina })));
    const e = d.escola;
    aba('Escola', [{ Nome: e.nome, Cabecalho: e.cabecalho, Bairro: e.bairro, CEP: e.cep, Telefone: e.telefone, Email: e.email, Diretor: e.diretor, 'Conselho padrão': e.conselho_padrao }]);
    aba('Usuários', d.perfis.map((p) => ({ Nome: p.nome, Email: p.email, Papel: p.papel, Ativo: p.ativo ? 'Sim' : 'Não' })));
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    baixar(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `Backup_DiarioDaGestao_${hoje()}.xlsx`);
  });
}

// ------------------------------------------------------------------ relatórios
// Datas sugeridas para cada bimestre (podem ser ajustadas na tela conforme o calendário da escola)
function datasBimestre(n, ano) {
  const p = { 1: ['02-01', '04-30'], 2: ['05-01', '07-15'], 3: ['07-16', '09-30'], 4: ['10-01', '12-31'] }[n];
  return { de: `${ano}-${p[0]}`, ate: `${ano}-${p[1]}` };
}

async function telaRelatorios() {
  telaCabecalho('Relatórios', true);
  const hoje = new Date();
  const ano = hoje.getFullYear();
  const mes = hoje.getMonth() + 1;
  const atual = mes <= 4 ? 1 : mes <= 7 ? 2 : mes <= 9 ? 3 : 4;
  const ini = datasBimestre(atual, ano);
  $tela.innerHTML = `
    <a class="botao secundario" href="#relatorio-aluno" style="margin:0 0 14px">🖨️ Relatório de um aluno (atendimento aos pais)</a>
    <form class="cartao" id="form">
      <h2>Relatório bimestral</h2>
      <p class="suave">Ficha de cada aluno que teve ocorrência no período, com as ocorrências e as datas.</p>
      <label>Bimestre<select id="bim">${[1, 2, 3, 4].map((n) => `<option value="${n}" ${n === atual ? 'selected' : ''}>${n}º bimestre de ${ano}</option>`).join('')}</select></label>
      <div class="duas"><label>De<input type="date" id="de" value="${ini.de}" required></label>
        <label>Até<input type="date" id="ate" value="${ini.ate}" required></label></div>
      <p class="suave">As datas são uma sugestão. Ajuste conforme o calendário da escola.</p>
      <label>Turma (opcional)<input id="serie" placeholder="Todas as turmas" autocomplete="off"></label>
      <label>Tipos de ocorrência</label>
      ${TIPOS.map((t) => `<label class="caixa" style="margin-top:6px"><input type="checkbox" class="tipo" value="${esc(t)}" checked> ${esc(t)}</label>`).join('')}
      <button class="botao" type="submit">📄 Gerar relatório em PDF</button>
    </form>`;
  $('#bim').onchange = () => { const d = datasBimestre(Number($('#bim').value), ano); $('#de').value = d.de; $('#ate').value = d.ate; };

  $('#form').onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = ev.submitter; const txt = btn.textContent; btn.disabled = true; btn.textContent = 'Gerando…';
    try {
      const tipos = [...$tela.querySelectorAll('.tipo:checked')].map((c) => c.value);
      if (!tipos.length) throw new Error('Marque pelo menos um tipo de ocorrência.');
      const serie = $('#serie').value.trim().replace(/[%,()]/g, ' ');
      const ocorrencias = [];
      for (let de = 0; ; de += 1000) {
        let q = sb.from('ocorrencias')
          .select('tipo,observacao,disciplina,ocorrido_em,registrado_por,estudante_id,estudantes!inner(id,nome,ra,dig_ra,serie,data_nascimento,responsavel,telefone,mae)')
          .gte('ocorrido_em', inicioDoDia($('#de').value)).lte('ocorrido_em', fimDoDia($('#ate').value))
          .in('tipo', tipos).order('ocorrido_em').range(de, de + 999);
        if (serie) q = q.ilike('estudantes.serie', `%${serie}%`);
        const { data, error } = await q;
        if (error) throw error;
        ocorrencias.push(...data);
        if (data.length < 1000) break;
      }
      await carregarNomes();
      for (const o of ocorrencias) o.autor = estado.nomes?.[o.registrado_por]?.nome || '';
      const porAluno = new Map();
      for (const o of ocorrencias) {
        if (!porAluno.has(o.estudante_id)) porAluno.set(o.estudante_id, { ...o.estudantes, ocorrencias: [] });
        porAluno.get(o.estudante_id).ocorrencias.push(o);
      }
      const alunos = [...porAluno.values()].sort((a, b) => (a.serie || '').localeCompare(b.serie || '') || a.nome.localeCompare(b.nome));
      const bim = $('#bim').value;
      const blob = await gerarRelatorioBimestral({
        titulo: `Relatório bimestral de ocorrências - ${bim}º bimestre`,
        periodo: { de: $('#de').value, ate: $('#ate').value },
        serie, escola: estado.escola, alunos, tipos,
      });
      baixar(blob, `Relatorio_${bim}o_bimestre_${ano}${serie ? '_' + serie.replace(/[^\w]+/g, '') : ''}.pdf`);
      if (!alunos.length) aviso('Nenhuma ocorrência no período. O PDF saiu só com o resumo.');
    } catch (e) {
      aviso(traduzErro(e), true);
    } finally { btn.disabled = false; btn.textContent = txt; }
  };
}

// ------------------------------------------------------------------ encaminhamentos (gestor e administrador)
// ------------------------------------------------------------------ relatório individual (atendimento aos pais)
async function telaRelatorioAluno(id) {
  telaCabecalho('Relatório do aluno', true);
  const prof = souProfessor();
  const ano = new Date().getFullYear();
  $tela.innerHTML = `
    <div class="cartao">
      <h2>Relatório para atendimento aos pais</h2>
      <p class="suave">${prof ? 'Traz as ocorrências de sala de aula do aluno, de todos os professores.' : 'Traz todas as ocorrências do aluno no período, com quem registrou e o encaminhamento.'}
        O PDF tem espaço para anotar o atendimento e para as assinaturas.</p>
      <div id="escolhido"></div>
      <div id="areaBusca">
        <label>Aluno<input id="busca" placeholder="Nome ou RA" autocomplete="off"></label>
        <ul class="lista" id="sugestoes"></ul>
      </div>
    </div>
    <form class="cartao" id="form" hidden>
      <div class="duas"><label>De<input type="date" id="de" value="${ano}-01-01"></label>
        <label>Até<input type="date" id="ate" value="${agoraLocal().slice(0, 10)}"></label></div>
      <label class="caixa" style="margin-top:6px"><input type="checkbox" id="tudo"> Todo o período (desde o primeiro registro)</label>
      <button class="botao" type="submit">📄 Gerar PDF</button>
    </form>`;
  let aluno = null;
  const escolher = (a) => {
    aluno = a;
    $('#escolhido').innerHTML = `<div class="nome" style="margin-top:8px">${esc(a.nome)}</div>
      <div class="detalhe">RA ${esc(a.ra)}${a.dig_ra ? '-' + esc(a.dig_ra) : ''} · ${esc(a.serie || '')}</div>
      <button class="botao secundario" type="button" id="trocar" style="margin-top:8px">Trocar aluno</button>`;
    $('#areaBusca').hidden = true; $('#form').hidden = false;
    $('#trocar').onclick = () => { aluno = null; $('#escolhido').innerHTML = ''; $('#areaBusca').hidden = false; $('#form').hidden = true; $('#busca').focus(); };
  };
  $('#tudo').onchange = (ev) => { $('#de').disabled = $('#ate').disabled = ev.target.checked; };

  if (id && !prof) {
    const { data, error } = await sb.from('estudantes').select('id,nome,ra,dig_ra,serie,data_nascimento,responsavel,telefone').eq('id', id).maybeSingle();
    if (error) throw error;
    if (data) escolher(data);
  }
  let t;
  $('#busca').oninput = () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      const termo = limparBusca($('#busca').value);
      if (termo.length < 2) { $('#sugestoes').innerHTML = ''; return; }
      const { data, error } = prof
        ? await sb.rpc('buscar_alunos', { termo })
        : await sb.from('estudantes').select('id,nome,ra,dig_ra,serie,data_nascimento,responsavel,telefone')
          .or(`nome.ilike.%${termo}%,ra.ilike.%${termo}%`).order('nome').limit(8);
      if (error) return aviso(traduzErro(error), true);
      $('#sugestoes').innerHTML = data.length
        ? data.map((a, i) => `<li><button class="item" type="button" data-i="${i}"><div class="nome">${esc(a.nome)}</div>
            <div class="detalhe">RA ${esc(a.ra)} · ${esc(a.serie || '')}</div></button></li>`).join('')
        : '<li class="suave">Nenhum estudante encontrado.</li>';
      $tela.querySelectorAll('#sugestoes button.item').forEach((b) => { b.onclick = () => escolher(data[b.dataset.i]); });
    }, 250);
  };
  if (!aluno) $('#busca').focus();

  $('#form').onsubmit = async (ev) => {
    ev.preventDefault();
    if (!aluno) return;
    const btn = ev.submitter; const txt = btn.textContent; btn.disabled = true; btn.textContent = 'Gerando…';
    try {
      const tudo = $('#tudo').checked;
      const de = $('#de').value; const ate = $('#ate').value;
      if (!tudo && (!de || !ate || de > ate)) throw new Error('Confira as datas do período.');
      const dentro = (iso) => tudo || (iso >= inicioDoDia(de) && iso <= fimDoDia(ate));
      let ocs;
      await carregarNomes();
      if (prof) {
        const { data, error } = await sb.rpc('ocorrencias_sala_do_aluno', { p_estudante: aluno.id });
        if (error) throw error;
        ocs = data.filter((o) => dentro(new Date(o.ocorrido_em).toISOString()));
      } else {
        let q = sb.from('ocorrencias').select('tipo,observacao,disciplina,ocorrido_em,registrado_por,encaminhamento')
          .eq('estudante_id', aluno.id).order('ocorrido_em');
        if (!tudo) q = q.gte('ocorrido_em', inicioDoDia(de)).lte('ocorrido_em', fimDoDia(ate));
        const { data, error } = await q;
        if (error) throw error;
        ocs = data.map((o) => ({ ...o, autor: estado.nomes?.[o.registrado_por]?.nome || '' }));
      }
      ocs.sort((x, y) => x.ocorrido_em.localeCompare(y.ocorrido_em));
      const papel = prof ? 'Professor(a)' : souGestor() ? 'Direção' : 'Escola';
      const blob = await gerarRelatorioIndividual({
        escola: estado.escola, aluno, periodo: tudo ? null : { de, ate }, ocorrencias: ocs,
        nota: prof ? 'Somente ocorrências de sala de aula.' : '',
        emitidoPor: `${estado.perfil.nome || ''}${estado.perfil.nome ? ' - ' : ''}${papel}`,
      });
      baixar(blob, `Relatorio_${aluno.nome.split(' ')[0]}_${(aluno.serie || '').replace(/[^\w]+/g, '')}_${agoraLocal().slice(0, 10)}.pdf`);
    } catch (e) {
      aviso(traduzErro(e), true);
    } finally { btn.disabled = false; btn.textContent = txt; }
  };
}

async function telaEncaminhamentos(aba = 'pendentes') {
  telaCabecalho('Encaminhamentos', true);
  await carregarNomes();
  let q = sb.from('ocorrencias')
    .select('id,tipo,observacao,disciplina,ocorrido_em,registrado_por,encaminhado_em,encaminhado_por,encaminhamento,estudante_id,estudantes!inner(nome,serie,ra,telefone,responsavel)')
    .in('tipo', TIPOS_SALA);
  q = aba === 'pendentes' ? q.is('encaminhado_em', null).order('ocorrido_em') : q.not('encaminhado_em', 'is', null).order('encaminhado_em', { ascending: false }).limit(100);
  const { data, error } = await q;
  if (error) throw error;
  $tela.innerHTML = `
    <div class="duas" style="margin-bottom:14px">
      <a class="botao ${aba === 'pendentes' ? '' : 'secundario'}" style="margin:0" href="#encaminhamentos/pendentes">⏳ Pendentes</a>
      <a class="botao ${aba === 'pendentes' ? 'secundario' : ''}" style="margin:0" href="#encaminhamentos/feitos">✔️ Encaminhadas</a>
    </div>
    ${!data.length ? `<div class="cartao"><p class="suave">${aba === 'pendentes' ? 'Nenhuma ocorrência de sala de aula aguardando encaminhamento. 🎉' : 'Nenhuma ocorrência encaminhada ainda.'}</p></div>` : ''}
    ${data.map((o, i) => {
      const e = o.estudantes;
      const msg = mensagemWhats(o.tipo, e.nome, o.disciplina);
      return `<div class="cartao" data-card="${i}">
        <div class="linha"><span class="etiqueta vermelha">${esc(o.tipo)}</span><span class="detalhe">${dataHora(o.ocorrido_em)}</span></div>
        <div class="nome" style="margin-top:8px"><a href="#aluno/${o.estudante_id}">${esc(e.nome)}</a> <span class="detalhe">· ${esc(e.serie || '')}</span></div>
        <div class="detalhe">${o.disciplina ? '📚 ' + esc(o.disciplina) + ' · ' : ''}Registrado${quemRegistrou(o).replace(' · ', ' ')}</div>
        ${o.observacao ? `<p style="margin-top:8px">${esc(o.observacao)}</p>` : ''}
        <div class="detalhe" style="margin-top:6px">Responsável: ${esc(e.responsavel || '—')} · ${esc(e.telefone || 'sem telefone')}</div>
        ${aba === 'pendentes' ? `
          <label>Mensagem para a família (pode editar)<textarea rows="5" data-msg="${i}">${esc(msg)}</textarea></label>
          ${linkWhats(e.telefone, 'x') ? `<button class="botao verde" data-whats="${i}">💬 Enviar pelo WhatsApp</button>`
            : '<p class="suave" style="margin-top:8px">Sem telefone válido no cadastro. Complete em Editar dados e contatos.</p>'}
          <label>Encaminhamento dado<input data-enc="${i}" placeholder="Ex.: Família avisada por WhatsApp; pais convocados para reunião"></label>
          <button class="botao secundario" data-marcar="${i}">✔️ Marcar como encaminhada</button>`
        : `<p class="detalhe" style="margin-top:8px;color:#22663f">✔️ ${dataHora(o.encaminhado_em)}${estado.nomes?.[o.encaminhado_por] ? ' por ' + esc(estado.nomes[o.encaminhado_por].nome) : ''}: ${esc(o.encaminhamento || '')}</p>`}
      </div>`;
    }).join('')}`;

  $tela.querySelectorAll('[data-whats]').forEach((b) => {
    b.onclick = () => {
      const i = b.dataset.whats;
      const link = linkWhats(data[i].estudantes.telefone, $tela.querySelector(`[data-msg="${i}"]`).value);
      window.open(link, '_blank', 'noopener');
      const enc = $tela.querySelector(`[data-enc="${i}"]`);
      if (!enc.value) enc.value = 'Família avisada por WhatsApp';
    };
  });
  $tela.querySelectorAll('[data-marcar]').forEach((b) => {
    b.onclick = async () => {
      const i = b.dataset.marcar;
      const texto = $tela.querySelector(`[data-enc="${i}"]`).value.trim();
      if (!texto) { aviso('Descreva o encaminhamento dado.', true); return; }
      b.disabled = true;
      const { data: feitos, error: err } = await sb.from('ocorrencias')
        .update({ encaminhado_em: new Date().toISOString(), encaminhado_por: estado.usuario.id, encaminhamento: texto })
        .eq('id', data[i].id).select('id');
      if (err || !feitos?.length) { b.disabled = false; aviso(err ? traduzErro(err) : 'Não foi possível marcar. Falta rodar o SQL do perfil gestor.', true); return; }
      aviso('Ocorrência encaminhada.');
      telaEncaminhamentos('pendentes');
    };
  });
}

// ------------------------------------------------------------------ meu perfil
const DISCIPLINAS = ['Língua Portuguesa', 'Matemática', 'Ciências', 'História', 'Geografia', 'Inglês', 'Arte',
  'Educação Física', 'Projeto de Vida', 'Tecnologia e Inovação', 'Física', 'Química', 'Biologia', 'Filosofia',
  'Sociologia', 'Educação Financeira', 'Redação', 'Eletiva', 'Orientação de Estudos'];

function campoDisciplina() {
  const minhas = estado.perfil?.disciplinas || [];
  if (!minhas.length) return `<label>Aula / disciplina<input id="disciplina" placeholder="Ex.: Matemática" autocomplete="off"></label>`;
  return `<label>Disciplina<select id="disciplinaSel">
      ${minhas.map((d) => `<option>${esc(d)}</option>`).join('')}<option value="__outra">Outra…</option></select></label>
    <label id="disciplinaOutraBox" hidden>Qual disciplina?<input id="disciplina" autocomplete="off"></label>`;
}
function ligarDisciplina() {
  const sel = $('#disciplinaSel');
  if (sel) sel.onchange = () => { $('#disciplinaOutraBox').hidden = sel.value !== '__outra'; };
}
function lerDisciplina() {
  const sel = $('#disciplinaSel');
  const v = sel && sel.value !== '__outra' ? sel.value : ($('#disciplina')?.value || '');
  return v.trim() || null;
}

async function telaPerfil() {
  telaCabecalho('Meu perfil', estado.perfil.perfil_completo !== false);
  const p = estado.perfil;
  const primeiro = p.perfil_completo === false;
  const minhas = p.disciplinas || [];
  const extras = minhas.filter((d) => !DISCIPLINAS.includes(d));
  $tela.innerHTML = `
    <form class="cartao" id="form">
      <h2>${primeiro ? 'Bem-vindo(a)! Complete seu cadastro' : 'Meus dados'}</h2>
      ${primeiro ? '<p class="suave">Seu nome aparece nas ocorrências que você registrar, para a gestão saber quem fez o registro.</p>' : ''}
      <label>Nome completo *<input id="nome" value="${esc(p.nome && p.nome !== p.email ? p.nome : '')}" required minlength="3" autocomplete="name"></label>
      <p class="suave" style="margin-top:6px">E-mail: ${esc(p.email)} · ${NOMES_PAPEL[p.papel] || p.papel}</p>
      ${souProfessor() || minhas.length ? `
        <label>Disciplinas que leciona</label>
        <div class="chips">${DISCIPLINAS.map((d) => `<label class="chip"><input type="checkbox" class="disc" value="${esc(d)}" ${minhas.includes(d) ? 'checked' : ''}> ${esc(d)}</label>`).join('')}</div>
        <label>Outras (separe por vírgula)<input id="outras" value="${esc(extras.join(', '))}" placeholder="Ex.: Robótica, Xadrez"></label>` : ''}
      <button class="botao" type="submit">💾 Salvar</button>
    </form>`;
  $('#form').onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = ev.submitter; btn.disabled = true;
    try {
      const nome = $('#nome').value.trim();
      const disciplinas = [...$tela.querySelectorAll('.disc:checked')].map((c) => c.value)
        .concat(($('#outras')?.value || '').split(',').map((x) => x.trim()).filter(Boolean));
      if (souProfessor() && !disciplinas.length) throw new Error('Marque pelo menos uma disciplina.');
      const { error } = await sb.rpc('atualizar_meu_perfil', { p_nome: nome, p_disciplinas: disciplinas });
      if (error) {
        if (/Could not find the function|does not exist/i.test(error.message)) throw new Error('Falta o administrador rodar o SQL "meu-perfil" no Supabase.');
        throw error;
      }
      Object.assign(estado.perfil, { nome, disciplinas: [...new Set(disciplinas)], perfil_completo: true });
      estado.nomes = null;
      aviso('Perfil salvo.');
      location.hash = '#inicio';
    } catch (e) { aviso(traduzErro(e), true); } finally { btn.disabled = false; }
  };
}

// ------------------------------------------------------------------ importar
// Lê CSV como texto (aceita UTF-8 e o padrão do Excel/Windows) e Excel como planilha
async function lerArquivoPlanilha(arq) {
  const buf = await arq.arrayBuffer();
  if (/\.csv$|\.txt$/i.test(arq.name) || arq.type === 'text/csv') {
    let texto;
    try { texto = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (_) { texto = new TextDecoder('windows-1252').decode(buf); }
    texto = texto.replace(/^﻿/, '');
    const sep = (texto.split('\n').slice(0, 5).join('').match(/;/g) || []).length ? ';' : ',';
    const wb = XLSX.read(texto, { type: 'string', raw: true, FS: sep });
    return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
  }
  const wb = XLSX.read(buf, { type: 'array', cellDates: true });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
}

async function telaContatos() {
  telaCabecalho('Baixar contatos', true);
  $tela.innerHTML = '<p class="carregando">Carregando…</p>';
  const alunos = (await buscarTudo('estudantes', 'id,nome,ra,serie,ativo,telefone', 'nome')).filter((a) => a.ativo);
  const { prontos, semTelefone, invalidos } = separarContatos(alunos);
  const fora = (titulo, lista) => (lista.length ? `<details style="margin-top:10px"><summary>${titulo}: ${lista.length}</summary>
    <ul class="lista">${lista.map((a) => `<li><a class="item" href="#editar-aluno/${a.id}"><div class="nome">${esc(a.nome)}</div>
      <div class="detalhe">${esc(a.serie || 'sem série')}${a.telefone ? ' · ' + esc(a.telefone) : ''}</div></a></li>`).join('')}</ul></details>` : '');
  $tela.innerHTML = `
    <div class="cartao">
      <h2>Contatos para o Google</h2>
      <p>${prontos.length} de ${qtdAlunos(alunos.length)} com telefone completo.</p>
      <p class="suave" style="margin-top:6px">No contato, o nome é o nome completo do aluno e o sobrenome é o RA.</p>
      <button class="botao" id="btContatos" ${prontos.length ? '' : 'disabled'}>📇 Baixar lista de contatos</button>
    </div>
    ${semTelefone.length || invalidos.length ? `<div class="cartao"><h2>Ficaram de fora</h2>
      <p class="suave">Toque no aluno para completar o telefone.</p>
      ${fora('Sem telefone', semTelefone)}${fora('Telefone sem DDD ou incompleto', invalidos)}</div>` : ''}
    <div class="cartao"><h2>Como colocar no Google</h2>
      <ol style="padding-left:20px">
        <li>No computador, abra <a href="https://contacts.google.com" target="_blank" rel="noopener">contacts.google.com</a> com a conta da escola.</li>
        <li>No menu à esquerda, toque em <b>Importar</b> e escolha o arquivo baixado.</li>
        <li>Os contatos aparecem no celular que usa a mesma conta.</li>
      </ol>
      <p class="suave" style="margin-top:8px">Ao importar de novo, apague antes os contatos da importação anterior, para não ficarem repetidos.</p></div>`;
  $('#btContatos').onclick = () => baixar(new Blob([csvGoogle(prontos)], { type: 'text/csv' }), `Contatos_alunos_${agoraLocal().slice(0, 10)}.csv`);
}

async function telaImportar() {
  telaCabecalho('Importar planilha', true);
  $tela.innerHTML = `
    <div class="cartao">
      <h2>Planilha de estudantes</h2>
      <p class="suave">Aceita a <b>Lista de Alunos por turma</b> do sistema da escola (CSV) e a planilha modelo
      (Aluno, RA, Dig RA, Série, Responsável, Telefone, Data Nascimento, Pai, Mãe, Endereço, Bairro, CEP).</p>
      <p class="suave" style="margin-top:6px">Alunos já cadastrados são atualizados pelo RA. Só os campos que vierem preenchidos no arquivo são atualizados:
      telefone, endereço e outros dados digitados no app não são apagados. Ninguém é excluído.</p>
      <label>Série / turma desta lista<input id="serieLista" placeholder="Ex.: 6°A (use quando o arquivo não traz a série)" autocomplete="off"></label>
      <label>Arquivo (.csv, .xlsx ou .xls)<input type="file" id="arquivo" accept=".xlsx,.xls,.csv"></label>
    </div>
    <div id="previa"></div>`;
  let linhas = null;
  const processar = async () => {
    if (!linhas) return;
    const { alunos, erros, semSerie } = lerLinhas(linhas, { serie: $('#serieLista').value });
    await mostrarPrevia(alunos, erros, semSerie);
  };
  $('#arquivo').onchange = async (ev) => {
    const arq = ev.target.files[0];
    if (!arq) return;
    $('#previa').innerHTML = '<p class="carregando">Lendo a planilha…</p>';
    try {
      linhas = await lerArquivoPlanilha(arq);
      await processar();
    } catch (e) {
      $('#previa').innerHTML = '';
      aviso('Não consegui ler o arquivo: ' + traduzErro(e), true);
    }
  };
  let t;
  $('#serieLista').oninput = () => { clearTimeout(t); t = setTimeout(processar, 400); };
}

async function mostrarPrevia(alunos, erros, semSerie = false) {
  const existentes = new Set();
  for (let i = 0; i < alunos.length; i += 300) {
    const ras = alunos.slice(i, i + 300).map((a) => a.ra);
    const { data, error } = await sb.from('estudantes').select('ra').in('ra', ras);
    if (error) throw error;
    data.forEach((d) => existentes.add(d.ra));
  }
  const novos = alunos.filter((a) => !existentes.has(a.ra)).length;
  const atualizados = alunos.length - novos;
  $('#previa').innerHTML = `
    <div class="cartao">
      <h2>Prévia</h2>
      <div class="numeros">
        <div><strong>${novos}</strong><span>novos</span></div>
        <div><strong>${atualizados}</strong><span>atualizados</span></div>
        <div><strong>${erros.length}</strong><span>avisos</span></div>
      </div>
      ${semSerie && alunos.length ? '<p class="suave" style="color:var(--vermelho);margin:6px 0">⚠️ O arquivo não traz a série. Preencha "Série / turma desta lista" acima antes de gravar.</p>' : ''}
      ${erros.length ? `<details><summary class="suave">Ver avisos</summary><ul class="lista">
        ${erros.map((e) => `<li class="detalhe">Linha ${e.linha}: ${esc(e.motivo)}</li>`).join('')}</ul></details>` : ''}
      ${alunos.length ? `<ul class="lista">${alunos.slice(0, 5).map((a) => `<li><div class="nome">${esc(a.nome)}</div>
        <div class="detalhe">RA ${esc(a.ra)} · ${esc(a.serie)}</div></li>`).join('')}
        ${alunos.length > 5 ? `<li class="suave">e mais ${alunos.length - 5}…</li>` : ''}</ul>
      <button class="botao" id="confirmar">Gravar ${alunos.length} estudante${alunos.length > 1 ? 's' : ''}</button>` : '<p>Nenhum estudante válido na planilha.</p>'}
    </div>`;
  $('#confirmar')?.addEventListener('click', async (ev) => {
    const btn = ev.target; btn.disabled = true;
    try {
      const escola_id = estado.perfil.escola_id;
      let feitos = 0;
      for (const grupo of prepararGravacao(alunos, existentes, escola_id)) {
        for (let i = 0; i < grupo.length; i += 500) {
          const lote = grupo.slice(i, i + 500);
          const { error } = await sb.from('estudantes').upsert(lote, { onConflict: 'escola_id,ra' });
          if (error) throw error;
          feitos += lote.length;
          btn.textContent = `Gravando… ${feitos}/${alunos.length}`;
        }
      }
      aviso(`Pronto! ${novos} novos e ${atualizados} atualizados.`);
      location.hash = '#alunos';
    } catch (e) {
      btn.disabled = false; btn.textContent = 'Tentar de novo';
      aviso(traduzErro(e), true);
    }
  });
}

// ------------------------------------------------------------------ escola
const CONSELHOS = [
  'Conselho Tutelar de Itapecerica da Serra - Jardim Jacira',
  'Conselho Tutelar de Itapecerica da Serra - Centro',
  'Conselho Tutelar de Embu-Guaçu - SP',
  'Conselho Tutelar de Juquitiba - SP',
  'Conselho Tutelar de São Lourenço da Serra - SP',
];

async function telaEscola() {
  if (!souAdmin()) { location.hash = '#inicio'; return; }
  telaCabecalho('Dados da escola', true);
  const e = estado.escola;
  let logoUrl = '';
  if (e.logo_path) {
    const { data } = await sb.storage.from('logos').createSignedUrl(e.logo_path, 3600);
    logoUrl = data?.signedUrl || '';
  }
  const input = (id, rotulo, extra = '') => `<label>${rotulo}<input id="${id}" value="${esc(e[id])}" ${extra}></label>`;
  $tela.innerHTML = `
    <form class="cartao" id="form">
      <h2>Identificação usada nos ofícios</h2>
      ${input('nome', 'Nome da escola', 'required')}
      <label>Cabeçalho oficial<textarea id="cabecalho" rows="2" placeholder="Ex.: SECRETARIA DA EDUCAÇÃO - E.E. ...">${esc(e.cabecalho)}</textarea></label>
      ${input('bairro', 'Bairro')}
      ${input('cep', 'CEP', 'inputmode="numeric"')}
      ${input('telefone', 'Telefone', 'inputmode="tel"')}
      ${input('email', 'E-mail', 'type="email"')}
      ${input('diretor', 'Diretor(a) responsável')}
      <label>Conselho Tutelar padrão<select id="conselho_padrao">
        ${CONSELHOS.map((c) => `<option ${c === e.conselho_padrao ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label>Brasão / logo (PNG ou JPG)<input type="file" id="logo" accept="image/png,image/jpeg"></label>
      ${logoUrl ? `<img class="logo-previa" src="${esc(logoUrl)}" alt="Logo atual">` : ''}
      <button class="botao" type="submit">Salvar</button>
    </form>`;
  $('#form').onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = ev.submitter; btn.disabled = true;
    try {
      const dados = {};
      ['nome', 'cabecalho', 'bairro', 'cep', 'telefone', 'email', 'diretor', 'conselho_padrao'].forEach((k) => { dados[k] = $('#' + k).value.trim(); });
      const arq = $('#logo').files[0];
      if (arq) {
        if (arq.size > 1024 * 1024) throw new Error('A imagem precisa ter menos de 1 MB.');
        const ext = arq.type === 'image/png' ? 'png' : 'jpg';
        const caminho = `${e.id}/logo.${ext}`;
        const { error } = await sb.storage.from('logos').upload(caminho, arq, { upsert: true, contentType: arq.type });
        if (error) throw error;
        dados.logo_path = caminho;
      }
      const { data, error } = await sb.from('escolas').update(dados).eq('id', e.id).select().single();
      if (error) throw error;
      estado.escola = data;
      aviso('Dados da escola salvos.');
      telaEscola();
    } catch (err) {
      aviso(traduzErro(err), true);
    } finally { btn.disabled = false; }
  };
}

// ------------------------------------------------------------------ usuários
async function telaUsuarios() {
  if (!souAdmin()) { location.hash = '#inicio'; return; }
  telaCabecalho('Usuários', true);
  const [{ data: perfis, error: e1 }, { data: convites, error: e2 }] = await Promise.all([
    sb.from('perfis').select('*').order('email'),
    sb.from('convites').select('*').order('email'),
  ]);
  if (e1 || e2) throw e1 || e2;
  const comConta = new Set(perfis.map((p) => p.email));
  const pendentes = convites.filter((c) => !comConta.has(c.email));
  $tela.innerHTML = `
    <form class="cartao" id="form">
      <h2>Autorizar nova pessoa</h2>
      <p class="suave">Depois de autorizar, avise a pessoa para abrir o app e tocar em "Primeiro acesso" com este e-mail.</p>
      <label>Nome<input id="nome" required></label>
      <label>E-mail<input id="email" type="email" required></label>
      <label>Papel<select id="papel"><option value="operador">Operador (registra e consulta)</option>
        <option value="gestor">Gestor – diretor/vice (encaminha as ocorrências para a família)</option>
        <option value="professor">Professor (só registra ocorrências de sala de aula)</option>
        <option value="admin">Administrador (também gerencia escola e usuários)</option></select></label>
      <button class="botao" type="submit">Autorizar</button>
    </form>
    <div class="cartao"><h2>Com acesso</h2><ul class="lista">
      ${perfis.map((p) => `<li class="linha"><div><div class="nome">${esc(p.nome || p.email)}</div>
        <div class="detalhe">${esc(p.email)} · ${NOMES_PAPEL[p.papel] || p.papel}</div></div>
        ${p.id === estado.usuario.id ? '<span class="etiqueta verde">você</span>'
          : `<button class="botao ${p.ativo ? 'secundario' : ''}" style="width:auto;margin:0;padding:8px 12px" data-perfil="${p.id}" data-ativo="${p.ativo}">
              ${p.ativo ? 'Bloquear' : 'Liberar'}</button>`}</li>`).join('')}
    </ul></div>
    ${pendentes.length ? `<div class="cartao"><h2>Autorizados, ainda sem senha</h2><ul class="lista">
      ${pendentes.map((c) => `<li class="linha"><div><div class="nome">${esc(c.nome || c.email)}</div>
        <div class="detalhe">${esc(c.email)}</div></div>
        <button class="link" data-convite="${esc(c.email)}">Remover</button></li>`).join('')}</ul></div>` : ''}`;

  $('#form').onsubmit = async (ev) => {
    ev.preventDefault();
    const { error } = await sb.from('convites').upsert({
      email: $('#email').value.trim().toLowerCase(),
      nome: $('#nome').value.trim(),
      papel: $('#papel').value,
      escola_id: estado.perfil.escola_id,
      criado_por: estado.usuario.id,
    });
    if (error) return aviso(traduzErro(error), true);
    aviso('Pessoa autorizada.');
    telaUsuarios();
  };
  $tela.querySelectorAll('[data-perfil]').forEach((b) => {
    b.onclick = async () => {
      const { error } = await sb.from('perfis').update({ ativo: b.dataset.ativo !== 'true' }).eq('id', b.dataset.perfil);
      if (error) return aviso(traduzErro(error), true);
      telaUsuarios();
    };
  });
  $tela.querySelectorAll('[data-convite]').forEach((b) => {
    b.onclick = async () => {
      const { error } = await sb.from('convites').delete().eq('email', b.dataset.convite);
      if (error) return aviso(traduzErro(error), true);
      telaUsuarios();
    };
  });
}

// ------------------------------------------------------------------ início do app
sb.auth.onAuthStateChange((evento) => {
  if (evento === 'PASSWORD_RECOVERY') telaNovaSenha();
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

if (SUPABASE_URL.includes('SEU-PROJETO')) {
  $tela.innerHTML = '<div class="cartao"><h2>Falta configurar</h2><p>Preencha o arquivo <b>js/config.js</b> com o endereço e a chave do Supabase.</p></div>';
} else {
  carregarSessao().then(() => { if (!location.hash.includes('type=recovery')) rotear(); });
}
