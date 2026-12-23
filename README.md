# Diário da Gestão – Busca Ativa Escolar

App para celular (e computador) da Escola Alexandre, com os dados salvos na nuvem (Supabase).

**Etapa 1 (esta versão):** login só para pessoas autorizadas, dados da escola, importação da planilha de alunos e consulta da ficha do aluno.
Próximas etapas: registro diário, ofícios ao Conselho Tutelar e relatórios.

## Passo a passo para colocar no ar

### 1. Criar o banco no Supabase (grátis)
1. Crie uma conta em <https://supabase.com> e clique em **New project**.
   - Nome: `diario-da-gestao` (ou o nome que preferir) · Região: **South America (São Paulo)** · guarde a senha do banco.
2. No menu da esquerda, abra **SQL Editor**, cole todo o conteúdo de `supabase/schema.sql`.
3. No fim do arquivo, troque `SEU_EMAIL_AQUI@exemplo.com` pelo **seu e-mail** (você será o administrador) e clique em **Run**.
4. Em **Authentication › Sign In / Providers › Email**: deixe **Email** ligado e **desligue "Confirm email"**.
   (Só e-mails autorizados conseguem criar conta, então a confirmação não é necessária, e o envio de e-mails do plano gratuito é limitado.)
5. Em **Project Settings › API** (ou **API Keys**), copie a **Project URL** e a chave **anon / publishable**.

### 2. Configurar o app
Abra `js/config.js` e cole a URL e a chave nos lugares indicados.

### 3. Publicar (grátis)
Opção recomendada, **GitHub Pages**:
1. No GitHub, crie o repositório `chegando-juntos` e envie estes arquivos.
2. Em **Settings › Pages**, escolha *Deploy from a branch*, branch `main`, pasta `/ (root)`.
3. O app fica em `https://SEU-USUARIO.github.io/chegando-juntos/`.

> O GitHub Pages gratuito exige repositório **público**. Isso é seguro: o código não tem dados de alunos nem senhas, e a chave do `config.js` é pública por natureza. Quem protege os dados são as regras do banco.
> Se preferir o repositório privado, use Netlify ou Cloudflare Pages (também grátis).

4. No Supabase, em **Authentication › URL Configuration**, coloque o endereço do app em **Site URL** (para o link de "Esqueci minha senha" funcionar).

### 4. Primeiro acesso
1. Abra o endereço do app no celular, toque em **Primeiro acesso**, use o e-mail que você colocou no passo 1.3 e crie sua senha.
2. Para instalar: no Android (Chrome) menu **⋮ › Instalar app**; no iPhone (Safari) **Compartilhar › Adicionar à Tela de Início**.
3. Em **Dados da escola**, preencha cabeçalho, diretor e logo.
4. Em **Importar planilha**, envie a planilha de alunos.
5. Em **Usuários**, autorize as outras pessoas da equipe. Cada uma entra em **Primeiro acesso** com o próprio e-mail.

## Segurança dos dados (LGPD)
- Ninguém cria conta sem ter sido autorizado pelo administrador.
- Cada pessoa só vê dados da própria escola (regras no banco, não só na tela).
- O administrador pode bloquear o acesso de alguém a qualquer momento em **Usuários**.
- Os dados ficam no servidor do Supabase nos Estados Unidos (us-east-1).

## Ambiente de teste (`teste/`)
Cópia completa do app em <https://diariodagestao.app.br/teste/>, ligada a outro projeto do Supabase (`diario-da-gestao-teste`), só com alunos fictícios. Funções novas são feitas e testadas ali primeiro.

Para levar uma função aprovada ao app real, nesta ordem:
1. Rode no banco **real** o SQL da função (ex.: `supabase/migracao-tutoria.sql`).
2. Copie os arquivos alterados de `teste/js` e `teste/css` para `js` e `css`, **menos `config.js`**. A faixa `.faixa-teste` e o `index.html` de teste ficam só no teste.
3. No `sw.js` do app real, inclua os arquivos novos na lista e aumente o número do `CACHE`. Não copie o `teste/sw.js`, que é só do teste.

Para a tutoria, também: troque o endereço da função no fim do SQL pelo do projeto real, publique `supabase/functions/avisar-tutor` com "Verify JWT" desligado, acrescente `importScripts('js/push-sw.js');` ao `sw.js` e copie o botão `btnAvisos` do `teste/index.html`.

## Estrutura
```
index.html            tela única do app
css/app.css           visual (pensado para celular)
js/app.js             telas e conexão com o Supabase
js/importacao.js      leitura da planilha
js/config.js          endereço e chave do Supabase
supabase/schema.sql   tabelas, regras de acesso e configuração inicial
sw.js, manifest       permitem instalar o app no celular
tests/                teste da leitura da planilha
```
