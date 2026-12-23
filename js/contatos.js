// Lista de contatos dos alunos no CSV que o Google Contatos importa.
// Cabeçalhos do modelo oficial: https://support.google.com/contacts/answer/15147365
import { numeroBR } from './ocorrencias.js';

const COLUNAS = ['First Name', 'Last Name', 'Phone 1 - Label', 'Phone 1 - Value'];
const campo = (v) => `"${String(v ?? '').replace(/\s+/g, ' ').trim().replace(/"/g, '""')}"`;

// Separa quem tem telefone com DDD de quem fica fora da lista
export function separarContatos(alunos) {
  const r = { prontos: [], semTelefone: [], invalidos: [] };
  for (const a of alunos) {
    const numero = numeroBR(a.telefone);
    if (numero) r.prontos.push({ nome: a.nome, ra: a.ra, telefone: '+55' + numero });
    else (String(a.telefone || '').trim() ? r.invalidos : r.semTelefone).push(a);
  }
  return r;
}

// Nome = nome completo do aluno; sobrenome = RA. Sem BOM, para o Google reconhecer a primeira coluna.
export function csvGoogle(contatos) {
  return [COLUNAS.join(','), ...contatos.map((c) => [c.nome, c.ra, 'Mobile', c.telefone].map(campo).join(','))].join('\r\n') + '\r\n';
}
