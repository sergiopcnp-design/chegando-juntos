import assert from 'node:assert/strict';
import { separarContatos, csvGoogle } from '../teste/js/contatos.js';

const r = separarContatos([
  { nome: 'João "Jota" da Silva', ra: '114514302', telefone: '(11) 98888-7777' },
  { nome: 'Ana Souza', ra: '2', telefone: '+55 11 4444-3333' },
  { nome: 'Sem Telefone', ra: '3', telefone: null },
  { nome: 'Sem DDD', ra: '4', telefone: '98888-7777' },
]);
assert.deepEqual(r.prontos.map((c) => c.telefone), ['+5511988887777', '+551144443333']);
assert.deepEqual(r.semTelefone.map((a) => a.ra), ['3']);
assert.deepEqual(r.invalidos.map((a) => a.ra), ['4']);
assert.equal(csvGoogle(r.prontos),
  'First Name,Last Name,Phone 1 - Label,Phone 1 - Value\r\n'
  + '"João ""Jota"" da Silva","114514302","Mobile","+5511988887777"\r\n'
  + '"Ana Souza","2","Mobile","+551144443333"\r\n');
console.log('contatos OK');
