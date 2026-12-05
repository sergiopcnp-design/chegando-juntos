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
