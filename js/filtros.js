// Filtros da lista de estudantes (ano, turma e cadastro incompleto). Sem dependências, para testar no Node.

// Campos que um cadastro precisa ter para ser considerado completo
export const CAMPOS_CADASTRO = [
  ['serie', 'série'],
  ['data_nascimento', 'nascimento'],
  ['responsavel', 'responsável'],
  ['telefone', 'telefone'],
  ['endereco', 'endereço'],
];

export function camposFaltando(a) {
  return CAMPOS_CADASTRO.filter(([k]) => !String(a[k] ?? '').trim()).map(([, rotulo]) => rotulo);
}

// "9°A", "9º B", "9 ano C" -> "9"; "1ª série EM" -> "1"; sem número -> ''
export function anoDaSerie(serie) {
  const m = String(serie || '').match(/^\s*(\d{1,2})/);
  return m ? String(+m[1]) : '';
}

const porTexto = (a, b) => a.localeCompare(b, 'pt-BR', { numeric: true });

// Listas para os seletores, a partir dos alunos carregados
export function opcoesFiltros(alunos) {
  const anos = new Set();
  const turmas = new Set();
  alunos.forEach((a) => {
    const s = String(a.serie || '').trim();
    if (!s) return;
    turmas.add(s);
    const ano = anoDaSerie(s);
    if (ano) anos.add(ano);
  });
  return { anos: [...anos].sort(porTexto), turmas: [...turmas].sort(porTexto) };
}

const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// f = { termo, ano, turma, incompletos, inativos }
export function filtrarAlunos(alunos, f = {}) {
  const termo = semAcento(f.termo).trim();
  return alunos.filter((a) => {
    if (!f.inativos && !a.ativo) return false;
    if (f.ano && anoDaSerie(a.serie) !== f.ano) return false;
    if (f.turma && String(a.serie || '').trim() !== f.turma) return false;
    if (f.incompletos && !camposFaltando(a).length) return false;
    if (termo && ![a.nome, a.ra, a.serie].some((v) => semAcento(v).includes(termo))) return false;
    return true;
  });
}
