# Permuta do Batalhão

App de permuta de serviço para o batalhão, estilo inDrive:

- **Disponíveis** — quem está livre para tirar serviço posta data, turno e preço.
- **Procurando** — quem precisa de alguém para o serviço posta data, turno e quanto paga.
- **Fechados** — permutas já fechadas, com quem fechou e por quanto.

Cada policial cria conta com nome, matrícula e senha. Dá para aceitar um anúncio
pelo preço anunciado ou negociar com contraproposta; o dono aceita ou recusa.
O dono também pode editar, cancelar e reabrir o próprio anúncio.

## Onde ficam os dados

Contas, anúncios, propostas e sessões ficam num banco **PostgreSQL** fora do
Render (o plano gratuito do Render apaga o disco a cada atualização, então
arquivo local não serve). Usamos o **Supabase** gratuito, e o app acessa o
banco pela variável de ambiente `DATABASE_URL`. As tabelas são criadas
automaticamente na primeira execução — não precisa rodar SQL nenhum.

## Publicar online (Supabase + Render, ambos gratuitos)

### 1. Criar o banco no Supabase

1. Crie uma conta gratuita em <https://supabase.com> (dá para entrar com o GitHub).
2. Clique em **New project**, dê um nome (ex.: `permuta-batalhao`), crie uma
   **senha do banco** e guarde essa senha — ela vai dentro do endereço de conexão.
3. Escolha a região mais perto (ex.: South America/São Paulo) e clique em
   **Create new project**. Aguarde o projeto ficar pronto (1–2 minutos).
4. No menu do projeto, clique em **Connect** (no topo) — ou em
   **Settings → Database**.
5. Copie a **connection string** do tipo **Session pooler** (ou
   **Transaction pooler**). Ela tem este formato:

   ```
   postgresql://postgres.xxxxxxxxxxxx:[SUA-SENHA]@aws-0-sa-east-1.pooler.supabase.com:5432/postgres
   ```

6. Troque `[SUA-SENHA]` pela senha do banco que você criou no passo 2.
   Esse endereço completo é o valor da `DATABASE_URL`. **Não compartilhe**
   esse endereço com ninguém — quem tem ele tem acesso ao banco.

> Use o endereço do **pooler** (o que tem `pooler.supabase.com`), não o de
> conexão direta. É o que funciona a partir do Render.

### 2. Ligar o banco no Render

1. Abra o serviço do app no [Render](https://render.com)
   (ou crie um: **New +** → **Web Service**, conecte o repositório do GitHub,
   **Build Command:** `npm install`, **Start Command:** `npm start`,
   **Instance Type:** **Free**).
2. No serviço, vá em **Environment** → **Add Environment Variable**.
3. **Key:** `DATABASE_URL` — **Value:** o endereço completo copiado do Supabase
   (já com a senha no lugar de `[SUA-SENHA]`).
4. Salve. O Render republica o app automaticamente; em 1–2 minutos ele volta
   no ar, já salvando tudo no banco.

Pronto. Daí em diante, atualizações do app **não apagam mais nada**: contas,
anúncios e logins continuam valendo depois de cada publicação.

### Atualizações do código

Toda vez que uma alteração é enviada para o GitHub, o Render publica a versão
nova automaticamente. Quem abrir o link já vê a versão atual, sem instalar
nem atualizar nada no celular.

### Avisos importantes sobre os planos gratuitos

- **O app "dorme" sem uso:** no plano gratuito do Render, depois de ~15
  minutos sem visitas, o serviço pausa. A primeira visita depois disso
  demora de 30 a 60 segundos para carregar; as seguintes são rápidas.
  O login continua salvo — só demora para abrir.
- **Projeto do Supabase pausa sem uso:** no plano gratuito, um projeto sem
  atividade por cerca de 1 semana é pausado e precisa ser reativado com um
  clique no painel do Supabase. Com o batalhão usando, isso não acontece.
- **Senha:** as senhas são guardadas com hash (scrypt), nunca em texto puro.
  Mesmo assim, oriente o pessoal a usar uma senha só para este app.

## Rodar no seu computador (teste local)

Você precisa do [Node.js](https://nodejs.org) instalado (versão 18 ou mais nova)
e de um banco PostgreSQL acessível. Pode usar o mesmo banco do Supabase:

```bash
cd permuta-batalhao-app
npm install
DATABASE_URL="postgresql://postgres.xxxx:SENHA@aws-0-sa-east-1.pooler.supabase.com:5432/postgres" npm start
```

Abra <http://localhost:3000> no navegador. Para parar, aperte `Ctrl+C`.
Sem a `DATABASE_URL`, o servidor não sobe e avisa o motivo no terminal.

Para testar sem banco nenhum (banco em memória, só para desenvolvimento):

```bash
npm install   # instala também o pg-mem (devDependency)
node test-pg.js
```

## Estrutura dos arquivos

```
permuta-batalhao-app/
├── server.js        # servidor (Node + Express + PostgreSQL)
├── package.json     # dependências: express e pg
├── index.html       # telas (entrada, abas, formulário)
├── style.css        # visual mobile-first
├── app.js           # lógica da tela
├── test-pg.js       # teste automatizado com banco em memória (dev)
└── README.md        # este arquivo
```

## Como funciona por dentro (resumo)

- Cadastro com nome, matrícula e senha; login com sessão por cookie de
  30 dias, guardada na tabela `sessions` do banco — por isso o login
  continua salvo mesmo quando o app é atualizado ou reiniciado.
- Anúncios compartilhados: o que um posta, todos veem, ordenados por data,
  com filtro por turno e busca por nome/observação.
- Aceitar pelo preço anunciado fecha a permuta; negociar envia contraproposta
  e o dono aceita (fecha) ou recusa.
- Persistência em PostgreSQL (tabelas `users`, `listings`, `proposals` e
  `sessions`, criadas automaticamente na inicialização).
