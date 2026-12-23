// Tutoria: leitura da planilha de professores e agrupamento dos alunos. Sem dependências, para testar no Node.
import { normalizar } from './importacao.js';

// Tipos da ficha de atendimento da escola
export const TIPOS_TUTORIA = ['Acadêmico', 'Pessoal', 'Profissional'];

const NOMES = ['nome', 'professor', 'professora', 'professor(a)', 'professores', 'docente', 'docentes', 'nome do professor',
  'nome do professor(a)', 'nome do docente', 'nome completo', 'servidor', 'nome do servidor'];
const DISCIPLINAS = ['disciplina', 'disciplinas', 'componente', 'componente curricular', 'materia'];

const texto = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

// Mesmo professor escrito com ou sem acento, em maiúsculas etc. tem a mesma chave
export const chaveProfessor = (nome) => normalizar(nome);

// Recebe as linhas da planilha e devolve { professores: [{ nome, chave, disciplina? }], erros }.
// Procura a coluna do nome pelo cabeçalho. Sem cabeçalho, só aceita planilha de uma coluna.
export function lerProfessores(linhas) {
  const erros = [];
  const cheias = (linhas || []).map((l) => l || []);
  let iCab = -1, cNome = -1, cDisc = -1;
  for (let i = 0; i < Math.min(cheias.length, 15); i++) {
    const cab = cheias[i].map(normalizar);
    cNome = cab.findIndex((c) => NOMES.includes(c));
    if (cNome >= 0) { iCab = i; cDisc = cab.findIndex((c) => DISCIPLINAS.includes(c)); break; }
  }
  if (iCab < 0) {
    const usadas = new Set();
    cheias.forEach((l) => l.forEach((c, j) => { if (texto(c)) usadas.add(j); }));
    if (!usadas.size) return { professores: [], erros: [{ linha: 1, motivo: 'A planilha está vazia.' }] };
    if (usadas.size > 1) {
      return { professores: [], erros: [{ linha: 1, motivo: 'Não encontrei a coluna com os nomes. Escreva "Professor" ou "Nome" no topo dela.' }] };
    }
    [cNome] = usadas;
  }
  const porChave = new Map();
  cheias.slice(iCab + 1).forEach((l, idx) => {
    if (l.every((c) => !texto(c))) return;
    const linha = iCab + idx + 2;
    const nome = texto(l[cNome]);
    if (!nome) { erros.push({ linha, motivo: 'Sem nome do professor.' }); return; }
    if (nome.length < 3 || !/\p{L}/u.test(nome)) { erros.push({ linha, motivo: `"${nome}" não parece um nome.` }); return; }
    const chave = chaveProfessor(nome);
    const disciplina = cDisc >= 0 ? texto(l[cDisc]) : '';
    const ja = porChave.get(chave);
    if (!ja) { porChave.set(chave, { nome, chave, disciplinas: disciplina ? [disciplina] : [] }); return; }
    // O mesmo professor pode aparecer uma vez por disciplina
    if (disciplina && !ja.disciplinas.some((d) => normalizar(d) === normalizar(disciplina))) ja.disciplinas.push(disciplina);
  });
  const professores = [...porChave.values()].map(({ nome, chave, disciplinas }) =>
    (disciplinas.length ? { nome, chave, disciplina: disciplinas.join(', ') } : { nome, chave }));
  return { professores, erros };
}

// Junta professores, alunos ativos e vínculos: tutorandos de cada professor e quem está sem tutor
export function agruparTutorias(professores, alunos, tutorias) {
  const tutorDe = new Map(tutorias.map((t) => [t.estudante_id, t.professor_id]));
  const grupos = new Map(professores.map((p) => [p.id, []]));
  const semTutor = [];
  alunos.filter((a) => a.ativo).forEach((a) => {
    const g = grupos.get(tutorDe.get(a.id));
    if (g) g.push(a); else semTutor.push(a);
  });
  return { tutorDe, grupos, semTutor };
}

// Quantas fichas de atendimento cada aluno tem
export function contarAtendimentos(registros) {
  const n = new Map();
  registros.forEach((r) => n.set(r.estudante_id, (n.get(r.estudante_id) || 0) + 1));
  return n;
}

// Datas em AAAA-MM-DD, contadas em UTC para não mudar de dia conforme o fuso
export function somarDias(data, dias) {
  const d = new Date(data + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export function segundaDaSemana(data) {
  return somarDias(data, -((new Date(data + 'T00:00:00Z').getUTCDay() + 6) % 7));
}

// Segunda-feira da semana anterior (a última semana completa, de segunda a domingo)
export const semanaAnterior = (hoje) => somarDias(segundaDaSemana(hoje), -7);
