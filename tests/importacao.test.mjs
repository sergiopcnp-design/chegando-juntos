import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { lerLinhas, converterData } from '../js/importacao.js';
const require = createRequire(process.env.NODE_MODULES_HINT || import.meta.url);
const XLSX = require('xlsx');

const arquivo = process.argv[2];
const wb = XLSX.readFile(arquivo, { cellDates: true });
const linhas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
const r = lerLinhas(linhas);
console.log(JSON.stringify(r, null, 1));
assert.equal(r.alunos.length, 1);
assert.equal(r.alunos[0].ra, '114514302');
assert.equal(r.alunos[0].data_nascimento, '2008-03-10');
assert.equal(r.erros.length, 0);

assert.equal(converterData('10/03/2008'), '2008-03-10');
assert.equal(converterData(39517), '2008-03-10');
assert.equal(converterData('xx'), null);

const r2 = lerLinhas([['Aluno','RA'],['A','1'],['','2'],['B',''],['C','1']]);
assert.equal(r2.alunos.length, 1); assert.equal(r2.alunos[0].nome, 'C'); assert.equal(r2.erros.length, 3);
// sem cabeçalho reconhecível: usa ordem padrão
const r3 = lerLinhas([['x','y','z'],['Ana','55','1','9A']]);
assert.equal(r3.alunos[0].serie, '9A');
console.log('OK');
