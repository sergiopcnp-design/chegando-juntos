import assert from 'node:assert/strict';
import { lerProfessores, agruparTutorias } from '../teste/js/tutoria.js';

const nomes = (r) => r.professores.map((p) => p.nome);

// Com cabeçalho, título antes dele, disciplina e a mesma pessoa em duas linhas
let r = lerProfessores([['Escola X'], [], ['Nº', 'Professor', 'Disciplina'], [1, ' José  Lima ', 'Arte'], [2, 'JOSE LIMA', 'História'], [3, '', 'Arte'], [4, 'Ana Reis', '']]);
assert.deepEqual(r.professores, [{ nome: 'José Lima', chave: 'jose lima', disciplina: 'Arte, História' }, { nome: 'Ana Reis', chave: 'ana reis' }]);
assert.deepEqual(r.erros.map((e) => e.linha), [6]);

// Uma coluna só, sem cabeçalho
assert.deepEqual(nomes(lerProfessores([['Ana Reis'], [''], ['Bia Luz']])), ['Ana Reis', 'Bia Luz']);
// Várias colunas sem cabeçalho reconhecido: pede o título em vez de adivinhar
r = lerProfessores([['123', 'Ana Reis'], ['456', 'Bia Luz']]);
assert.equal(r.professores.length, 0);
assert.match(r.erros[0].motivo, /Professor/);
assert.equal(lerProfessores([]).erros.length, 1);
assert.deepEqual(nomes(lerProfessores([['Nome'], ['12345'], ['Ana Reis']])), ['Ana Reis']);

// Agrupamento: inativo não conta; vínculo com professor que não existe = sem tutor
const g = agruparTutorias([{ id: 'p1' }, { id: 'p2' }],
  [{ id: 'a', ativo: true }, { id: 'b', ativo: true }, { id: 'c', ativo: false }, { id: 'd', ativo: true }],
  [{ estudante_id: 'a', professor_id: 'p1' }, { estudante_id: 'c', professor_id: 'p1' }, { estudante_id: 'd', professor_id: 'px' }]);
assert.deepEqual(g.grupos.get('p1').map((a) => a.id), ['a']);
assert.deepEqual(g.grupos.get('p2'), []);
assert.deepEqual(g.semTutor.map((a) => a.id), ['b', 'd']);
console.log('OK');
