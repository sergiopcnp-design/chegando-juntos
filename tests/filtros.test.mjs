import assert from 'node:assert/strict';
import { anoDaSerie, opcoesFiltros, filtrarAlunos, camposFaltando } from '../js/filtros.js';

assert.equal(anoDaSerie('9°A'), '9');
assert.equal(anoDaSerie(' 6º B'), '6');
assert.equal(anoDaSerie('1ª série EM'), '1');
assert.equal(anoDaSerie('Multisseriada'), '');
assert.equal(anoDaSerie(null), '');

const completo = { serie: '9°A', data_nascimento: '2010-01-01', responsavel: 'Mãe', telefone: '11999999999', endereco: 'Rua X' };
const alunos = [
  { ...completo, id: 1, nome: 'Ana', ra: '1', ativo: true },
  { ...completo, id: 2, nome: 'João', ra: '2', serie: '9°B', telefone: '', ativo: true },
  { ...completo, id: 3, nome: 'Bia', ra: '3', serie: '6°A', ativo: true },
  { ...completo, id: 4, nome: 'Caio', ra: '4', serie: '10°A', ativo: false },
  { ...completo, id: 5, nome: 'Davi', ra: '5', serie: '', ativo: true },
];
const ids = (l) => l.map((a) => a.id);

assert.deepEqual(opcoesFiltros(alunos), { anos: ['6', '9', '10'], turmas: ['6°A', '9°A', '9°B', '10°A'] });
assert.deepEqual(camposFaltando(alunos[1]), ['telefone']);
assert.deepEqual(camposFaltando(alunos[4]), ['série']);
assert.deepEqual(ids(filtrarAlunos(alunos)), [1, 2, 3, 5]);
assert.deepEqual(ids(filtrarAlunos(alunos, { inativos: true })), [1, 2, 3, 4, 5]);
assert.deepEqual(ids(filtrarAlunos(alunos, { ano: '9' })), [1, 2]);
assert.deepEqual(ids(filtrarAlunos(alunos, { ano: '1' })), []);
assert.deepEqual(ids(filtrarAlunos(alunos, { turma: '9°B' })), [2]);
assert.deepEqual(ids(filtrarAlunos(alunos, { incompletos: true })), [2, 5]);
assert.deepEqual(ids(filtrarAlunos(alunos, { ano: '9', incompletos: true })), [2]);
assert.deepEqual(ids(filtrarAlunos(alunos, { termo: 'joao' })), [2]);
assert.deepEqual(ids(filtrarAlunos(alunos, { termo: '6°' })), [3]);
console.log('filtros ok');
