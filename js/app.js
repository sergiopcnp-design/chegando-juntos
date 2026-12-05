import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import * as XLSX from 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { lerLinhas } from './importacao.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const estado = { usuario: null, perfil: null, escola: null };
const $tela = document.getElementById('tela');

// ------------------------------------------------------------------ utilidades
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel) => $tela.querySelector(sel);
const souAdmin = () => estado.perfil?.papel === 'admin';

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
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Sem conexão com a internet.';
  return m;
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
  await sb.auth.signOut();
  Object.assign(estado, { usuario: null, perfil: null, escola: null });
  location.hash = '#entrar';
  rotear();
};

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
  escola: telaEscola,
  usuarios: telaUsuarios,
};

async function rotear() {
  const [nome, param] = (location.hash.slice(1) || 'inicio').split('/');
  if (!estado.usuario) return telaEntrar();
  if (!estado.perfil) return telaSemAcesso();
  const fn = rotas[nome] || telaInicio;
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
  telaCabecalho('Chegando Juntos', false);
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
  telaCabecalho('Chegando Juntos', false);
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
  telaCabecalho('Chegando Juntos', false);
  const { count } = await sb.from('estudantes').select('id', { count: 'exact', head: true }).eq('ativo', true);
  $tela.innerHTML = `
    <div class="cartao">
      <p>Olá${estado.perfil.nome ? ', ' + esc(estado.perfil.nome) : ''}! <span class="suave">${count ?? 0} estudantes cadastrados.</span></p>
    </div>
    <nav class="menu">
      <a href="#alunos"><span class="ic">🧑‍🎓</span><strong>Estudantes</strong><small>Buscar e ver a ficha</small></a>
      <a href="#importar"><span class="ic">📥</span><strong>Importar planilha</strong><small>Excel ou CSV</small></a>
      <a class="desativado"><span class="ic">📋</span><strong>Registro diário</strong><small>Próxima etapa</small></a>
      <a class="desativado"><span class="ic">📝</span><strong>Ofícios</strong><small>Próxima etapa</small></a>
      ${souAdmin() ? `
      <a href="#escola"><span class="ic">🏫</span><strong>Dados da escola</strong><small>Cabeçalho, logo, diretor</small></a>
      <a href="#usuarios"><span class="ic">👥</span><strong>Usuários</strong><small>Quem pode acessar</small></a>` : ''}
    </nav>`;
}

// ------------------------------------------------------------------ estudantes
async function telaAlunos() {
  telaCabecalho('Estudantes', true);
  $tela.innerHTML = `
    <div class="cartao">
      <label>Buscar por nome, RA ou série<input id="busca" type="search" placeholder="Ex.: João, 114514302, 9°A" autocomplete="off"></label>
    </div>
    <div class="cartao"><ul class="lista" id="lista"><li class="suave">Carregando…</li></ul></div>`;
  const listar = async () => {
    const termo = $('#busca').value.trim().replace(/[%,()]/g, ' ');
    let q = sb.from('estudantes').select('id,nome,ra,dig_ra,serie').eq('ativo', true).order('nome').limit(100);
    if (termo) q = q.or(`nome.ilike.%${termo}%,ra.ilike.%${termo}%,serie.ilike.%${termo}%`);
    const { data, error } = await q;
    if (error) return aviso(traduzErro(error), true);
    $('#lista').innerHTML = data.length
      ? data.map((a) => `<li><button class="item" data-id="${a.id}">
          <div class="nome">${esc(a.nome)}</div>
          <div class="detalhe">RA ${esc(a.ra)}${a.dig_ra ? '-' + esc(a.dig_ra) : ''} · ${esc(a.serie || 'sem série')}</div></button></li>`).join('')
      : `<li class="suave">${termo ? 'Nenhum estudante encontrado.' : 'Nenhum estudante cadastrado. Importe a planilha.'}</li>`;
    $tela.querySelectorAll('button.item').forEach((b) => { b.onclick = () => { location.hash = '#aluno/' + b.dataset.id; }; });
  };
  let t;
  $('#busca').oninput = () => { clearTimeout(t); t = setTimeout(listar, 250); };
  await listar();
}

async function telaAluno(id) {
  telaCabecalho('Ficha do estudante', true);
  const { data: a, error } = await sb.from('estudantes').select('*').eq('id', id).single();
  if (error) throw error;
  const campo = (rotulo, valor) => `<dt>${rotulo}</dt><dd>${esc(valor) || '—'}</dd>`;
  const tel = (a.telefone || '').replace(/\D/g, '');
  $tela.innerHTML = `
    <div class="cartao">
      <h2>${esc(a.nome)}</h2>
      <dl class="ficha">
        ${campo('RA', a.ra + (a.dig_ra ? '-' + a.dig_ra : ''))}
        ${campo('Série', a.serie)}
        ${campo('Data de nascimento', dataBR(a.data_nascimento))}
        ${campo('Responsável', a.responsavel)}
        ${campo('Telefone', a.telefone)}
        ${campo('Mãe', a.mae)}
        ${campo('Pai', a.pai)}
        ${campo('Endereço', [a.endereco, a.bairro, a.cep && 'CEP ' + a.cep].filter(Boolean).join(' · '))}
      </dl>
      ${tel ? `<a class="botao" href="tel:${tel}">📞 Ligar para o responsável</a>` : ''}
    </div>
    <p class="suave">Atualizado em ${new Date(a.atualizado_em).toLocaleString('pt-BR')}</p>`;
}

// ------------------------------------------------------------------ importar
async function telaImportar() {
  telaCabecalho('Importar planilha', true);
  $tela.innerHTML = `
    <div class="cartao">
      <h2>Planilha de estudantes</h2>
      <p class="suave">Colunas: Aluno, RA, Dig RA, Série, Responsável, Telefone, Data Nascimento, Pai, Mãe, Endereço, Bairro, CEP.
      Alunos já cadastrados são atualizados pelo RA. Ninguém é apagado.</p>
      <label>Arquivo (.xlsx, .xls ou .csv)<input type="file" id="arquivo" accept=".xlsx,.xls,.csv"></label>
    </div>
    <div id="previa"></div>`;
  $('#arquivo').onchange = async (ev) => {
    const arq = ev.target.files[0];
    if (!arq) return;
    $('#previa').innerHTML = '<p class="carregando">Lendo a planilha…</p>';
    try {
      const buf = await arq.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array', cellDates: true });
      const linhas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
      const { alunos, erros } = lerLinhas(linhas);
      await mostrarPrevia(alunos, erros);
    } catch (e) {
      $('#previa').innerHTML = '';
      aviso('Não consegui ler o arquivo: ' + traduzErro(e), true);
    }
  };
}

async function mostrarPrevia(alunos, erros) {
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
      for (let i = 0; i < alunos.length; i += 500) {
        btn.textContent = `Gravando… ${Math.min(i + 500, alunos.length)}/${alunos.length}`;
        const lote = alunos.slice(i, i + 500).map((a) => ({ ...a, escola_id, ativo: true }));
        const { error } = await sb.from('estudantes').upsert(lote, { onConflict: 'escola_id,ra' });
        if (error) throw error;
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
        <option value="admin">Administrador (também gerencia escola e usuários)</option></select></label>
      <button class="botao" type="submit">Autorizar</button>
    </form>
    <div class="cartao"><h2>Com acesso</h2><ul class="lista">
      ${perfis.map((p) => `<li class="linha"><div><div class="nome">${esc(p.nome || p.email)}</div>
        <div class="detalhe">${esc(p.email)} · ${p.papel === 'admin' ? 'Administrador' : 'Operador'}</div></div>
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
