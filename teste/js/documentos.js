// Geração do Ofício ao Conselho Tutelar em PDF e Word.
// Mesmo modelo da ferramenta antiga. As bibliotecas são carregadas só quando usadas.

const LIBS = {
  jspdf: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  autotable: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.5.28/jspdf.plugin.autotable.min.js',
  docx: 'https://unpkg.com/docx@8.5.0/build/index.umd.js',
};

const carregados = {};
function carregarScript(url) {
  if (!carregados[url]) {
    carregados[url] = new Promise((ok, erro) => {
      const s = document.createElement('script');
      s.src = url;
      s.onload = ok;
      s.onerror = () => { delete carregados[url]; erro(new Error('Não consegui carregar a biblioteca de documentos. Verifique a internet.')); };
      document.head.appendChild(s);
    });
  }
  return carregados[url];
}

export const CIDADE = 'Itapecerica da Serra';

export const PROVIDENCIAS = [
  ['visita', 'Visita familiar', 'Visita Familiar'],
  ['carta', 'Carta', 'Envio de Carta'],
  ['bilhete', 'Bilhete pelo aluno(a)', 'Bilhete encaminhado'],
  ['ligacao', 'Ligação para responsável', 'Contato Telefônico'],
  ['celular', 'Celular', 'Celular'],
  ['fixo', 'Fixo', 'Telefone Fixo'],
  ['outros', 'Outros', 'Outros'],
];

function dataExtenso(iso) {
  return new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function textosOficio(d) {
  const f = d.f || {};
  const motivos = [f.evasao && 'Evasão Escolar', f.faltas && 'Faltas Injustificadas Reiteradas'].filter(Boolean);
  const nivel = [f.infantil && 'Infantil', f.fundamental && 'Fundamental', f.medio && 'Médio'].filter(Boolean);
  const prov = PROVIDENCIAS.filter(([k]) => f[k]).map(([, , txt]) => txt);
  return {
    motivos: motivos.length ? motivos.join(' e ') : 'Não Informado',
    nivel: nivel.length ? nivel.join(' / ') : 'Não especificado',
    providencias: prov.length ? prov.join(', ') : 'Nenhuma registrada',
    ra: d.aluno.ra ? `${d.aluno.ra}${d.aluno.dig_ra ? '-' + d.aluno.dig_ra : ''}` : '',
  };
}

export function nomeArquivo(d, ext) {
  const nome = (d.aluno.nome || 'Estudante').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '_');
  return `Oficio_${d.numero.replace('/', '-')}_${nome}.${ext}`;
}

// ------------------------------------------------------------------ PDF
export async function gerarPDF(d) {
  await carregarScript(LIBS.jspdf);
  await carregarScript(LIBS.autotable);
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const e = d.escola, a = d.aluno, f = d.f || {};
  const t = textosOficio(d);

  if (d.logo) { try { doc.addImage(d.logo.dataUrl, d.logo.formato, 15, 12, 22, 22); } catch (_) { /* logo inválido: segue sem */ } }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
  doc.text(doc.splitTextToSize((e.cabecalho || 'UNIDADE REGIONAL DE ENSINO').toUpperCase(), 150), 42, 18);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  doc.text(`Ofício Escolar Nº ${d.numero}`, 42, 30);
  doc.line(15, 38, 195, 38);

  doc.setFontSize(11);
  doc.text(`${CIDADE}, ${dataExtenso(d.data)}.`, 195, 46, { align: 'right' });
  doc.setFont('helvetica', 'bold');
  doc.text('Ao Ilustríssimo(a) Conselheiro(a) Tutelar', 15, 54);
  doc.setFont('helvetica', 'normal');
  doc.text(d.conselho || '', 15, 59);
  doc.setFontSize(12); doc.setFont('helvetica', 'bold');
  doc.text('COMUNICADO FORMAL DE BUSCA ATIVA ESCOLAR', 105, 72, { align: 'center' });

  const estilo = { theme: 'striped', rowPageBreak: 'avoid', headStyles: { fillColor: [15, 76, 129] }, styles: { fontSize: 9 }, columnStyles: { 0: { cellWidth: 48, fontStyle: 'bold' } } };
  doc.autoTable({
    ...estilo, startY: 78,
    head: [[{ content: '1. DADOS COMPLEMENTARES DA UNIDADE DE ENSINO', colSpan: 2 }]],
    body: [
      ['Nome da Escola:', e.nome || ''],
      ['Bairro / CEP:', `${e.bairro || ''} | CEP: ${e.cep || ''}`],
      ['Contatos:', `Tel: ${e.telefone || ''} | E-mail: ${e.email || ''}`],
      ['Motivação do Ofício:', t.motivos],
    ],
  });
  doc.autoTable({
    ...estilo, startY: doc.lastAutoTable.finalY + 6,
    head: [[{ content: '2. DADOS IDENTIFICATÓRIOS DO ESTUDANTE', colSpan: 2 }]],
    body: [
      ['Nome do Aluno:', a.nome || ''],
      ['RA do Aluno:', t.ra],
      ['Data de Nascimento:', a.data_nascimento || ''],
      ['Filiação:', `Mãe: ${a.mae || ''}\nPai: ${a.pai || ''}`],
      ['Responsável Legal:', a.responsavel || ''],
      ['Endereço Residencial:', `${a.endereco || ''} - Bairro: ${a.bairro || ''} - CEP: ${a.cep || ''}`],
      ['Telefone de Contato:', a.telefone || ''],
    ],
  });
  doc.autoTable({
    ...estilo, startY: doc.lastAutoTable.finalY + 6,
    head: [[{ content: '3. QUADRO DE INFREQUÊNCIA E NÍVEL EDUCACIONAL', colSpan: 2 }]],
    body: [
      ['Nível de Ensino:', t.nivel],
      ['Série / Ano Atual:', f.serie || ''],
      ['Total de Faltas:', `${f.quantidadeFaltas || '0'} ausências acumuladas.`],
      ['Datas das Faltas:', f.datasFaltas || 'Não especificadas'],
      ['Análise Crítica da Escola:', f.observacoesAluno || 'Sem observações adicionais'],
    ],
  });
  doc.autoTable({
    ...estilo, startY: doc.lastAutoTable.finalY + 6,
    head: [[{ content: '4. DIAGNÓSTICO SOCIOFAMILIAR E ESTRATÉGIAS EXECUTADAS', colSpan: 2 }]],
    body: [
      ['Meios de Contato Tentados:', t.providencias],
      ['Situação Sociofamiliar:', f.situacaoFamiliar || 'Não informada'],
      ['Motivações Justificadas:', f.motivosFaltas || 'Nenhum motivo alegado pelos responsáveis'],
      ['Encaminhamentos Internos:', f.encaminhamentos || 'Nenhum encaminhamento registrado'],
      ['Cronograma de Ações:', `Data Limite Retorno: ${f.retornoAluno || '-'}\nEnvio ao Conselho: ${f.dataConselho || '-'}\nOutros Órgãos: ${f.outrosOrgaos || '-'}`],
    ],
  });

  let y = doc.lastAutoTable.finalY + 25;
  if (y > 260) { doc.addPage(); y = 40; }
  doc.line(55, y, 155, y);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
  doc.text(e.diretor || 'Gestor Escolar Responsável', 105, y + 6, { align: 'center' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
  doc.text('Assinatura / Carimbo', 105, y + 11, { align: 'center' });
  return doc.output('blob');
}

// ------------------------------------------------------------------ Word
export async function gerarWord(d) {
  await carregarScript(LIBS.docx);
  const { Document, Packer, Paragraph, TextRun, AlignmentType, ImageRun } = window.docx;
  const e = d.escola, a = d.aluno, f = d.f || {};
  const t = textosOficio(d);
  const marca = (v) => (v ? '( X ) ' : '(   ) ');
  const caixa = (v, txt) => (v ? `[X] ${txt} ` : `[ ] ${txt} `);
  const p = (text) => new Paragraph({ text });
  const titulo = (text) => new Paragraph({ spacing: { before: 200 }, children: [new TextRun({ text, bold: true, size: 22 })] });
  const filhos = [];

  if (d.logo) {
    try {
      const b64 = d.logo.dataUrl.split(',')[1];
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      filhos.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ data: bytes, transformation: { width: 60, height: 60 } })] }));
    } catch (_) { /* segue sem logo */ }
  }

  filhos.push(
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: (e.cabecalho || 'UNIDADE REGIONAL DE ENSINO').toUpperCase(), bold: true, size: 20 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `Ofício Escolar Nº ${d.numero}`, size: 20 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: '-------------------------------------------------------------------------------------------------', color: '888888' })] }),
    new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `${CIDADE}, ${dataExtenso(d.data)}.` })] }),
    new Paragraph({ children: [new TextRun({ text: 'Ao Ilustríssimo(a) Conselheiro(a) Tutelar', bold: true })] }),
    new Paragraph({ children: [new TextRun({ text: d.conselho || '', bold: true })] }),
    new Paragraph({ spacing: { before: 200, after: 200 }, alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'REQUERIMENTO DE ATUAÇÃO - BUSCA ATIVA ESCOLAR', bold: true, size: 24 })] }),
    p('Enquadramento Legal da Ocorrência:'),
    p(marca(f.evasao) + 'Evasão Escolar Caracterizada'),
    p(marca(f.faltas) + 'Infrequência Injustificada Reiterada'),

    titulo('1. Identificação Estrutural da Escola'),
    p('Unidade de Ensino: ' + (e.nome || '')),
    p(`Endereço / Bairro: ${e.bairro || ''} | CEP: ${e.cep || ''}`),
    p(`Contatos e Meios Eletrônicos: ${e.telefone || ''} | ${e.email || ''}`),

    titulo('2. Ficha Qualificativa do Aluno(a)'),
    p('Nome do Estudante: ' + (a.nome || '')),
    p('RA do Estudante: ' + t.ra),
    p('Data de Nascimento: ' + (a.data_nascimento || '')),
    p('Nome da Mãe: ' + (a.mae || '')),
    p('Nome do Pai: ' + (a.pai || '')),
    p('Responsável Legal: ' + (a.responsavel || '')),
    p(`Endereço Residencial: ${a.endereco || ''} - Bairro: ${a.bairro || ''} - CEP: ${a.cep || ''}`),
    p('Telefone de Contato: ' + (a.telefone || '')),

    titulo('3. Registro de Infrequência Acadêmica'),
    p('Nível de Ensino: ' + caixa(f.infantil, 'Infantil') + caixa(f.fundamental, 'Fundamental') + caixa(f.medio, 'Médio')),
    p('Série / Ano / Turma: ' + (f.serie || '')),
    p(`Quantidade de Faltas: ${f.quantidadeFaltas || '0'} faltas registradas.`),
    p('Datas das Ausências: ' + (f.datasFaltas || '')),
    p('Relato Técnico Escolar: ' + (f.observacoesAluno || '')),

    titulo('4. Providências Prévias e Diagnóstico Sociofamiliar'),
    p('Ações Realizadas: ' + PROVIDENCIAS.map(([k, rot]) => caixa(f[k], rot)).join('')),
    p('Situação Sociofamiliar/Vulnerabilidades: ' + (f.situacaoFamiliar || '')),
    p('Justificativas/Motivos das Ausências: ' + (f.motivosFaltas || '')),
    p('Encaminhamentos Efetuados: ' + (f.encaminhamentos || '')),
    p('Data Limite de Retorno Planejada: ' + (f.retornoAluno || '')),
    p('Data do Encaminhamento ao Conselho Tutelar: ' + (f.dataConselho || '')),
    p('Encaminhamento a Outros Órgãos da Rede: ' + (f.outrosOrgaos || '')),

    new Paragraph({ text: '' }),
    new Paragraph({ text: '' }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: '__________________________________________________', bold: true })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: e.diretor || 'Direção da Unidade de Ensino', bold: true, size: 22 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Assinatura e Carimbo da Direção', size: 16 })] }),
  );

  const doc = new Document({ sections: [{ children: filhos }] });
  return Packer.toBlob(doc);
}

// Mostra o documento pronto com botões para abrir, compartilhar ou baixar.
// No celular, baixar automaticamente costuma ser bloqueado (principalmente no iPhone),
// por isso a pessoa toca no botão.
export function baixar(blob, nome) {
  const url = URL.createObjectURL(blob);
  const tipo = blob.type || (nome.endsWith('.pdf') ? 'application/pdf'
    : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  const arquivo = new File([blob], nome, { type: tipo });
  const podeCompartilhar = !!(navigator.canShare && navigator.canShare({ files: [arquivo] }));

  document.getElementById('docPronto')?.remove();
  const fundo = document.createElement('div');
  fundo.id = 'docPronto';
  fundo.className = 'doc-fundo';
  fundo.innerHTML = `<div class="doc-caixa" role="dialog" aria-label="Documento pronto">
      <h2>📄 Documento pronto</h2>
      <p class="suave" style="word-break:break-all">${nome.replace(/[<>&"]/g, '')}</p>
      ${podeCompartilhar ? '<button class="botao" data-acao="compartilhar">📤 Compartilhar ou salvar</button>' : ''}
      <a class="botao ${podeCompartilhar ? 'secundario' : ''}" href="${url}" download="${nome}" data-acao="baixar">⬇️ Baixar</a>
      ${tipo === 'application/pdf' ? `<a class="botao secundario" href="${url}" target="_blank" rel="noopener">👁️ Abrir</a>` : ''}
      <button class="link" data-acao="fechar" style="display:block;margin:6px auto 0">Fechar</button>
    </div>`;
  document.body.appendChild(fundo);
  const fechar = () => { fundo.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); };
  fundo.querySelector('[data-acao="fechar"]').onclick = fechar;
  fundo.onclick = (ev) => { if (ev.target === fundo) fechar(); };
  fundo.querySelector('[data-acao="compartilhar"]')?.addEventListener('click', async () => {
    try { await navigator.share({ files: [arquivo], title: nome }); } catch (_) { /* cancelado */ }
  });
}

// ------------------------------------------------------------------ Relatório bimestral
// d = { titulo, periodo: {de, ate} (AAAA-MM-DD), serie, escola, alunos: [{ ...estudante, ocorrencias: [{tipo, observacao, ocorrido_em}] }] }
export async function gerarRelatorioBimestral(d) {
  await carregarScript(LIBS.jspdf);
  await carregarScript(LIBS.autotable);
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const br = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
  const dh = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const azul = [15, 76, 129];

  const cabecalho = () => {
    doc.setFillColor(...azul); doc.rect(0, 0, 210, 14, 'F');
    doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
    doc.text(d.titulo.toUpperCase(), 15, 9.5);
    doc.setTextColor(0, 0, 0);
  };
  cabecalho();
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
  doc.text(doc.splitTextToSize(d.escola.cabecalho || d.escola.nome || '', 180), 15, 23);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  doc.text(`Período: ${br(d.periodo.de)} a ${br(d.periodo.ate)}${d.serie ? '   ·   Turma: ' + d.serie : '   ·   Todas as turmas'}`, 15, 31);
  doc.text(`Emitido em ${new Date().toLocaleString('pt-BR')}`, 15, 36);

  // Resumo
  const todas = d.alunos.flatMap((a) => a.ocorrencias);
  const selecionados = d.tipos || [...new Set(todas.map((o) => o.tipo))];
  const comRegistro = selecionados.filter((t) => todas.some((o) => o.tipo === t));
  const tipos = comRegistro.length ? comRegistro : selecionados;
  doc.autoTable({
    startY: 41,
    head: [[{ content: `RESUMO: ${d.alunos.length} aluno(s) com ocorrências, ${todas.length} ocorrência(s)`, colSpan: 2 }]],
    body: tipos.map((t) => [t, String(todas.filter((o) => o.tipo === t).length)]),
    theme: 'grid', headStyles: { fillColor: azul, fontSize: 9 }, styles: { fontSize: 9 },
    columnStyles: { 1: { halign: 'center', cellWidth: 30 } }, tableWidth: 110,
  });

  if (!d.alunos.length) {
    doc.setFontSize(11);
    doc.text('Nenhuma ocorrência registrada no período.', 15, doc.lastAutoTable.finalY + 12);
  }

  d.alunos.forEach((a, i) => {
    let y = doc.lastAutoTable.finalY + 10;
    if (y > 240) { doc.addPage(); y = 24; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
    doc.text(`${i + 1}. ${a.nome}`, 15, y);
    doc.autoTable({
      startY: y + 3,
      body: [
        ['RA:', `${a.ra || ''}${a.dig_ra ? '-' + a.dig_ra : ''}`, 'Turma:', a.serie || '-'],
        ['Nascimento:', br(a.data_nascimento) || '-', 'Responsável:', a.responsavel || '-'],
        ['Telefone:', a.telefone || '-', 'Mãe:', a.mae || '-'],
      ],
      theme: 'plain', styles: { fontSize: 8.5, cellPadding: 1.2 }, margin: { top: 20 },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 24 }, 1: { cellWidth: 60 }, 2: { fontStyle: 'bold', cellWidth: 24 } },
    });
    doc.autoTable({
      startY: doc.lastAutoTable.finalY + 1,
      head: [['Data / hora', 'Ocorrência', 'Observação']],
      body: a.ocorrencias.map((o) => [dh(o.ocorrido_em), o.tipo + (o.disciplina ? `\n(${o.disciplina})` : '') + (o.autor ? `\nPor: ${o.autor}` : ''), o.observacao || '-']),
      theme: 'striped', headStyles: { fillColor: azul, fontSize: 8.5 }, styles: { fontSize: 8.5 },
      columnStyles: { 0: { cellWidth: 32 }, 1: { cellWidth: 34 } },
      margin: { top: 20 },
    });
  });

  const n = doc.getNumberOfPages();
  for (let p = 1; p <= n; p++) {
    doc.setPage(p);
    if (p > 1) cabecalho();
    doc.setFontSize(8); doc.setTextColor(120);
    doc.text(`Página ${p} de ${n}`, 195, 290, { align: 'right' });
  }
  return doc.output('blob');
}

// ------------------------------------------------------------------ Lista de tutorados por professor
// d = { escola, umaPorFolha, listas: [{ nome, disciplina, semTutor, alunos: [{ nome, ra, serie }] }] }
export async function gerarListaTutorados(d) {
  await carregarScript(LIBS.jspdf);
  await carregarScript(LIBS.autotable);
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const azul = [15, 76, 129];
  const escola = doc.setFont('helvetica', 'bold').setFontSize(11).splitTextToSize(d.escola.cabecalho || d.escola.nome || '', 180);
  const topo = 23 + escola.length * 5;

  // Cabeçalho da escola em toda folha: cada uma pode ser entregue separada
  const cabecalho = () => {
    doc.setFillColor(...azul); doc.rect(0, 0, 210, 14, 'F');
    doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
    doc.text(d.listas.every((p) => p.semTutor) ? 'TUTORIA: ALUNOS SEM TUTOR' : 'TUTORIA: LISTA DE TUTORADOS', 15, 9.5);
    doc.setTextColor(0, 0, 0); doc.setFontSize(11);
    doc.text(escola, 15, 22);
  };

  let y = topo;
  d.listas.forEach((p, i) => {
    // Não deixar o nome do professor sozinho no fim da folha
    if (i && (d.umaPorFolha || y > 245)) { doc.addPage(); y = topo; }
    const detalhe = `${p.disciplina ? p.disciplina + ' - ' : ''}${p.alunos.length} ${p.semTutor ? 'aluno' : 'tutorado'}${p.alunos.length === 1 ? '' : 's'}`;
    doc.autoTable({
      startY: y,
      // O nome do tutor vai no cabeçalho da tabela para se repetir quando a lista continua em outra folha
      head: [[{ content: `${p.semTutor ? '' : 'Tutor(a): '}${p.nome}\n${detalhe}`, colSpan: 4, styles: { fillColor: [232, 239, 246], textColor: 20, fontSize: 11, halign: 'left' } }],
        ['Nº', 'Estudante', 'RA', 'Turma']],
      body: p.alunos.map((a, n) => [String(n + 1), a.nome, a.ra || '-', a.serie || '-']),
      theme: 'grid', headStyles: { fillColor: azul, fontSize: 9.5 }, styles: { fontSize: 9.5 }, rowPageBreak: 'avoid',
      columnStyles: { 0: { cellWidth: 12, halign: 'center' }, 2: { cellWidth: 36 }, 3: { cellWidth: 28 } },
      margin: { top: topo, left: 15, right: 15, bottom: 16 },
    });
    y = doc.lastAutoTable.finalY + 9;
  });

  const n = doc.getNumberOfPages();
  for (let p = 1; p <= n; p++) {
    doc.setPage(p);
    cabecalho();
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120);
    doc.text(`Emitido em ${new Date().toLocaleDateString('pt-BR')}`, 15, 290);
    doc.text(`Página ${p} de ${n}`, 195, 290, { align: 'right' });
  }
  return doc.output('blob');
}

// ------------------------------------------------------------------ Relatório individual (atendimento aos pais)
// d = { escola, aluno: {nome, ra, dig_ra, serie, data_nascimento?, responsavel?, telefone?, mae?},
//       periodo: {de, ate} | null, ocorrencias: [{tipo, disciplina, autor, observacao, ocorrido_em, encaminhamento}],
//       nota (texto opcional abaixo do período), emitidoPor }
export async function gerarRelatorioIndividual(d) {
  await carregarScript(LIBS.jspdf);
  await carregarScript(LIBS.autotable);
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const br = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
  const dh = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const azul = [15, 76, 129];
  const a = d.aluno;
  const cabecalho = () => {
    doc.setFillColor(...azul); doc.rect(0, 0, 210, 14, 'F');
    doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
    doc.text('RELATÓRIO DE OCORRÊNCIAS DO ESTUDANTE', 15, 9.5);
    doc.setTextColor(0, 0, 0);
  };
  cabecalho();
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
  const linhasEscola = doc.splitTextToSize(d.escola?.cabecalho || d.escola?.nome || '', 180);
  doc.text(linhasEscola, 15, 23);
  let y = 23 + linhasEscola.length * 5 + 3;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  doc.text(d.periodo ? `Período: ${br(d.periodo.de)} a ${br(d.periodo.ate)}` : 'Período: todos os registros', 15, y);
  if (d.nota) { y += 5; doc.setFontSize(9); doc.setTextColor(90); doc.text(d.nota, 15, y); doc.setTextColor(0); doc.setFontSize(10); }

  const ficha = [['Estudante:', a.nome || '', 'Turma:', a.serie || '-'], ['RA:', `${a.ra || ''}${a.dig_ra ? '-' + a.dig_ra : ''}`, 'Nascimento:', br(a.data_nascimento) || '-']];
  if (a.responsavel !== undefined) ficha.push(['Responsável:', a.responsavel || '-', 'Telefone:', a.telefone || '-']);
  doc.autoTable({
    startY: y + 4, body: ficha, theme: 'grid', styles: { fontSize: 9, cellPadding: 1.8 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 26, fillColor: [238, 243, 248] }, 1: { cellWidth: 72 }, 2: { fontStyle: 'bold', cellWidth: 26, fillColor: [238, 243, 248] } },
  });

  const tipos = [...new Set(d.ocorrencias.map((o) => o.tipo))];
  if (tipos.length) {
    doc.autoTable({
      startY: doc.lastAutoTable.finalY + 5,
      head: [[{ content: `RESUMO: ${d.ocorrencias.length} ocorrência(s)`, colSpan: 2 }]],
      body: tipos.map((t) => [t, String(d.ocorrencias.filter((o) => o.tipo === t).length)]),
      theme: 'grid', headStyles: { fillColor: azul, fontSize: 9 }, styles: { fontSize: 9 },
      columnStyles: { 1: { halign: 'center', cellWidth: 25 } }, tableWidth: 110,
    });
    doc.autoTable({
      startY: doc.lastAutoTable.finalY + 5,
      head: [['Data / hora', 'Ocorrência', 'Observação', 'Encaminhamento']],
      body: d.ocorrencias.map((o) => [dh(o.ocorrido_em),
        o.tipo + (o.disciplina ? `\n(${o.disciplina})` : '') + (o.autor ? `\nPor: ${o.autor}` : ''),
        o.observacao || '-', o.encaminhamento || '-']),
      theme: 'striped', headStyles: { fillColor: azul, fontSize: 8.5 }, styles: { fontSize: 8.5 },
      columnStyles: { 0: { cellWidth: 28 }, 1: { cellWidth: 40 }, 3: { cellWidth: 38 } }, margin: { top: 20 },
    });
  } else {
    doc.text('Nenhuma ocorrência registrada no período.', 15, doc.lastAutoTable.finalY + 10);
  }

  // Atendimento e assinaturas
  y = (doc.lastAutoTable.finalY || y) + 12;
  if (y > 215) { doc.addPage(); y = 26; }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
  doc.text('Registro do atendimento ao responsável', 15, y);
  doc.setFont('helvetica', 'normal'); doc.setDrawColor(170);
  for (let i = 1; i <= 4; i++) doc.line(15, y + i * 8, 195, y + i * 8);
  y += 44;
  const hoje = new Date();
  doc.text(`${CIDADE}, ${hoje.getDate()} de ${hoje.toLocaleString('pt-BR', { month: 'long' })} de ${hoje.getFullYear()}.`, 15, y);
  y += 22;
  doc.setDrawColor(0);
  doc.line(15, y, 95, y); doc.line(115, y, 195, y);
  doc.setFontSize(9);
  doc.text('Responsável pelo estudante', 55, y + 5, { align: 'center' });
  doc.text(d.emitidoPor || 'Escola', 155, y + 5, { align: 'center' });

  const n = doc.getNumberOfPages();
  for (let p = 1; p <= n; p++) {
    doc.setPage(p);
    if (p > 1) cabecalho();
    doc.setFontSize(8); doc.setTextColor(120);
    doc.text(`Emitido em ${hoje.toLocaleString('pt-BR')}  ·  Documento com dados de estudante: uso restrito ao atendimento`, 15, 290);
    doc.text(`Página ${p} de ${n}`, 195, 290, { align: 'right' });
    doc.setTextColor(0);
  }
  return doc.output('blob');
}
