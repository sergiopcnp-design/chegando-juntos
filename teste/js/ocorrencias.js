// Regras das ocorrências (funções puras, testáveis fora do navegador)

export const TIPOS_FREQUENCIA = ['Entrada Atrasada', 'Saída Antecipada', 'Contato Inicial', '1ª Notificação', '2ª Notificação'];
export const TIPOS_SALA = ['Indisciplina / conversa excessiva', 'Desrespeito ou agressão verbal', 'Agressão física',
  'Uso de celular', 'Sem material ou tarefa', 'Saída da sala sem autorização', 'Dano ao patrimônio', 'Outro (sala de aula)'];
export const TIPOS = [...TIPOS_FREQUENCIA, ...TIPOS_SALA];
export const ehSala = (tipo) => TIPOS_SALA.includes(tipo);

// <select> com os tipos agrupados
export function opcoesTipos(tipos = TIPOS) {
  const grupo = (rot, lista) => {
    const l = lista.filter((t) => tipos.includes(t));
    return l.length ? `<optgroup label="${rot}">${l.map((t) => `<option>${t}</option>`).join('')}</optgroup>` : '';
  };
  return grupo('Frequência e busca ativa', TIPOS_FREQUENCIA) + grupo('Sala de aula', TIPOS_SALA);
}

export const GRUPOS = [
  { nome: 'Entradas atrasadas', cor: '#2b6cb0', tipos: ['Entrada Atrasada'] },
  { nome: 'Saídas antecipadas', cor: '#dd6b20', tipos: ['Saída Antecipada'] },
  { nome: 'Ações de busca ativa', cor: '#e53e3e', tipos: ['Contato Inicial', '1ª Notificação', '2ª Notificação'] },
  { nome: 'Sala de aula', cor: '#6b46c1', tipos: TIPOS_SALA },
];

export function contarPorTipo(ocorrencias) {
  return GRUPOS.map((g) => ({ ...g, total: ocorrencias.filter((o) => g.tipos.includes(o.tipo)).length }));
}

// Mesmos textos da ferramenta antiga
export function mensagemWhats(tipo, nomeAluno, disciplina = '') {
  if (tipo === 'Entrada Atrasada') {
    return `Prezada família,\n\nInformamos que o(a) estudante *${nomeAluno}* registrou entrada atrasada na unidade escolar hoje.\n\nA assiduidade é fundamental para o sucesso pedagógico.\n\nAtenciosamente,\nEquipe de Gestão Escolar.`;
  }
  if (TIPOS_SALA.includes(tipo)) {
    return `Prezada família,\n\nInformamos que o(a) estudante *${nomeAluno}* teve hoje um registro de ocorrência em sala de aula${disciplina ? `, na aula de ${disciplina}` : ''} (${tipo}).\n\nSolicitamos que entrem em contato com a escola para conversarmos.\n\nAtenciosamente,\nEquipe de Gestão Escolar.`;
  }
  if (tipo === 'Saída Antecipada') {
    return `Prezada família,\n\nInformamos que o(a) estudante *${nomeAluno}* retirou-se antecipadamente da escola na data de hoje.\n\nAtenciosamente,\nEquipe Escolar.`;
  }
  return `Prezada família,\n\nConstatamos oscilações na frequência escolar do(a) estudante *${nomeAluno}*. Solicitamos o comparecimento dos responsáveis à secretaria escolar para alinhamento das ações de Busca Ativa.\n\nAtenciosamente,\nDireção Escolar.`;
}

// Só os dígitos, com DDD e sem o 55; devolve null se o telefone não tiver DDD + número
export function numeroBR(telefone) {
  let tel = String(telefone || '').replace(/\D/g, '');
  if (tel.startsWith('55') && tel.length >= 12) tel = tel.slice(2);
  return tel.length < 10 || tel.length > 11 ? null : tel;
}

// Monta o link do WhatsApp; devolve null se o telefone não tiver DDD + número
export function linkWhats(telefone, texto) {
  const tel = numeroBR(telefone);
  return tel && `https://wa.me/55${tel}?text=${encodeURIComponent(texto)}`;
}

// Converte "AAAA-MM-DD" (data local) para início/fim do dia em ISO
export function inicioDoDia(data) { return data ? new Date(data + 'T00:00:00').toISOString() : null; }
export function fimDoDia(data) { return data ? new Date(data + 'T23:59:59.999').toISOString() : null; }

// Valor para <input type="datetime-local"> com a hora local atual
export function agoraLocal(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// Sugere a turma do ano seguinte: "6°A" -> "7°A". 9º ano do fundamental e 3ª série do médio -> '' (formou).
export function proximaTurma(serie) {
  const s = String(serie || '').trim();
  const m = s.match(/^(\D*?)(\d{1,2})(.*)$/);
  if (!m) return s;
  const n = parseInt(m[2], 10);
  const medio = /s[ée]rie|\bEM\b|m[ée]dio/i.test(s);
  if ((medio && n >= 3) || (!medio && n >= 9)) return '';
  return m[1] + (n + 1) + m[3];
}
