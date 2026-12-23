// Leitura da planilha de estudantes.
// Função pura: recebe as linhas (array de arrays) e devolve os alunos prontos para gravar,
// mais a lista de problemas encontrados. Aceita a planilha modelo e a "Lista de Alunos"
// por turma exportada pelo sistema da escola (com títulos antes do cabeçalho).
// Campos vazios no arquivo NÃO entram no resultado, para não apagar o que foi preenchido no app.

const COLUNAS = [
  // campo no banco, nomes aceitos no cabeçalho (sem acento, minúsculo)
  ['nome', ['aluno', 'nome', 'nome do aluno', 'estudante', 'nome do estudante']],
  ['ra', ['ra', 'ra do aluno']],
  ['dig_ra', ['dig ra', 'digito ra', 'dig. ra', 'digito do ra', 'dig']],
  ['serie', ['serie', 'ano', 'turma', 'serie/ano', 'ano/serie']],
  ['responsavel', ['responsavel', 'nome do responsavel', 'responsavel legal']],
  ['telefone', ['telefone', 'celular', 'whatsapp', 'fone']],
  ['data_nascimento', ['data nascimento', 'data de nascimento', 'nascimento', 'dt nascimento']],
  ['pai', ['pai', 'nome do pai', 'filiacao 2', 'filiacao2']],
  ['mae', ['mae', 'nome da mae', 'filiacao 1', 'filiacao1', 'filiacao']],
  ['endereco', ['endereco', 'endereco residencial', 'rua']],
  ['bairro', ['bairro']],
  ['cep', ['cep']],
];

export function normalizar(texto) {
  return String(texto ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[._]/g, ' ').replace(/\s+/g, ' ').trim();
}

function texto(v) {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

function pad(n) { return String(n).padStart(2, '0'); }

// Converte data da planilha para AAAA-MM-DD (ou null se vazia/inválida)
export function converterData(v) {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date && !isNaN(v)) {
    return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  }
  if (typeof v === 'number' || /^\d{4,6}(\.\d+)?$/.test(String(v).trim())) {
    // Número de série do Excel (dias desde 30/12/1899)
    const dias = Math.floor(Number(v));
    const d = new Date(Date.UTC(1899, 11, 30) + dias * 86400000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (m) {
    let [, dia, mes, ano] = m;
    if (ano.length === 2) ano = (Number(ano) > 30 ? '19' : '20') + ano;
    if (Number(mes) < 1 || Number(mes) > 12 || Number(dia) < 1 || Number(dia) > 31) return null;
    return `${ano}-${pad(mes)}-${pad(dia)}`;
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}

// Descobre a posição de cada campo pelo cabeçalho; se não reconhecer,
// usa a ordem padrão da planilha modelo (mesma da ferramenta antiga).
export function mapearCabecalho(cabecalho) {
  const nomes = (cabecalho || []).map(normalizar);
  const mapa = {};
  let reconhecidos = 0;
  for (const [campo, aceitos] of COLUNAS) {
    const i = nomes.findIndex((n) => aceitos.includes(n));
    if (i >= 0) { mapa[campo] = i; reconhecidos++; }
  }
  if (reconhecidos < 2) {
    COLUNAS.forEach(([campo], i) => { mapa[campo] = i; });
  }
  return mapa;
}

// RA só com números e sem zeros à esquerda (o sistema exporta "000115578086")
export function normalizarRA(v) {
  return String(v ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
}

// Procura a linha de cabeçalho nas primeiras linhas (o sistema põe títulos antes dela)
function acharCabecalho(linhas) {
  for (let i = 0; i < Math.min(linhas.length, 15); i++) {
    const nomes = (linhas[i] || []).map(normalizar);
    let n = 0;
    for (const [, aceitos] of COLUNAS) if (nomes.some((x) => aceitos.includes(x))) n++;
    if (n >= 2) return i;
  }
  return 0;
}

export function lerLinhas(linhas, opcoes = {}) {
  const alunos = [];
  const erros = [];
  const seriePadrao = texto(opcoes.serie);
  const iCab = linhas?.length ? acharCabecalho(linhas) : 0;
  if (!linhas || linhas.length < iCab + 2) {
    return { alunos, erros: [{ linha: 1, motivo: 'A planilha está vazia ou só tem o cabeçalho.' }] };
  }
  const mapa = mapearCabecalho(linhas[iCab]);
  if (mapa.nome === undefined || mapa.ra === undefined) {
    return { alunos, erros: [{ linha: iCab + 1, motivo: 'Não encontrei as colunas "Aluno" e "RA".' }] };
  }
  const vistos = new Map();

  linhas.slice(iCab + 1).forEach((linha, idx) => {
    const numLinha = iCab + idx + 2; // número da linha como aparece no Excel
    if (!linha || linha.every((c) => texto(c) === '')) return;
    const pega = (campo) => (mapa[campo] === undefined ? '' : linha[mapa[campo]]);

    const nome = texto(pega('nome'));
    const ra = normalizarRA(pega('ra'));
    if (!nome) { erros.push({ linha: numLinha, motivo: 'Sem nome do aluno.' }); return; }
    if (!ra) { erros.push({ linha: numLinha, motivo: `"${nome}" está sem RA.` }); return; }
    if (vistos.has(ra)) {
      erros.push({ linha: numLinha, motivo: `RA ${ra} repetido (já aparece na linha ${vistos.get(ra)}). Usei a última.` });
      const i = alunos.findIndex((a) => a.ra === ra);
      alunos.splice(i, 1);
    }
    vistos.set(ra, numLinha);

    const aluno = { nome, ra };
    for (const campo of ['dig_ra', 'serie', 'responsavel', 'telefone', 'pai', 'mae', 'endereco', 'bairro', 'cep']) {
      const v = texto(pega(campo));
      if (v) aluno[campo] = v;
    }
    if (!aluno.serie && seriePadrao) aluno.serie = seriePadrao;

    const dataBruta = pega('data_nascimento');
    const data = converterData(dataBruta);
    if (data) aluno.data_nascimento = data;
    else if (texto(dataBruta)) erros.push({ linha: numLinha, motivo: `Data de nascimento de "${nome}" não reconhecida (${texto(dataBruta)}).` });

    alunos.push(aluno);
  });

  const temSerie = alunos.some((a) => a.serie);
  return { alunos, erros, semSerie: !temSerie };
}

// Separa em lotes com as mesmas colunas, para que a gravação só altere
// os campos que vieram preenchidos no arquivo.
// Para alunos novos, usa a mãe/filiação como responsável quando o arquivo não traz responsável.
export function prepararGravacao(alunos, rasExistentes, escola_id) {
  const grupos = new Map();
  for (const a of alunos) {
    const linha = { ...a, escola_id, ativo: true };
    if (!rasExistentes.has(a.ra) && !linha.responsavel && linha.mae) linha.responsavel = linha.mae;
    const chave = Object.keys(linha).sort().join(',');
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(linha);
  }
  return [...grupos.values()];
}
