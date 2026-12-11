# Permuta do Batalhão

App de permuta de serviço para o batalhão, estilo inDrive:

- **Disponíveis** — quem está livre para tirar serviço posta data, turno e preço.
- **Procurando** — quem precisa de alguém para o serviço posta data, turno e quanto paga.
- **Fechados** — permutas já fechadas, com quem fechou e por quanto.

Cada policial cria conta com nome, matrícula e senha. Dá para aceitar um anúncio
pelo preço anunciado ou negociar com contraproposta; o dono aceita ou recusa.
O dono também pode cancelar e reabrir o próprio anúncio.

Na primeira execução, o app vem com anúncios de exemplo (rotulados como
"Exemplo") para visualizar. Depois de testar, remova-os pelo botão
"Remover anúncios de exemplo" na tela principal.

## Rodar no seu computador (teste local)

Você precisa do [Node.js](https://nodejs.org) instalado (versão 18 ou mais nova).

```bash
cd permuta-batalhao-app
npm install
npm start
```

Abra <http://localhost:3000> no navegador. Para parar, aperte `Ctrl+C` no terminal.

Os dados (contas, anúncios, propostas) ficam salvos no arquivo `data.json`,
criado automaticamente na primeira execução.

## Publicar online no Render (plano gratuito)

O [Render](https://render.com) hospeda o app de graça e gera um link público
para mandar para o pessoal do batalhão.

1. **Suba o código para o GitHub**
   - Crie uma conta gratuita em <https://github.com> (se ainda não tiver).
   - Crie um repositório novo (pode ser privado), por exemplo `permuta-batalhao`.
   - Envie os arquivos desta pasta para o repositório. Não envie a pasta
     `node_modules` nem o arquivo `data.json` (o `.gitignore` já cuida disso).

2. **Crie o serviço no Render**
   - Crie uma conta gratuita em <https://render.com> (dá para entrar com o GitHub).
   - Clique em **New +** → **Web Service**.
   - Conecte o repositório `permuta-batalhao` que você criou.
   - Preencha:
     - **Name:** `permuta-batalhao` (ou outro nome — ele vira parte do link)
     - **Region:** a mais perto (ex.: Ohio/US ou São Paulo, se aparecer)
     - **Branch:** `main`
     - **Build Command:** `npm install`
     - **Start Command:** `npm start`
     - **Instance Type:** **Free**
   - Clique em **Create Web Service** e aguarde alguns minutos.
   - Quando terminar, o Render mostra o link do app, algo como
     `https://permuta-batalhao.onrender.com`. É esse link que você manda
     para o batalhão.

3. **Atualizações**
   - Toda vez que você enviar uma alteração para o GitHub, o Render publica
     a versão nova automaticamente. Quem abrir o link já vê a versão atual,
     sem instalar nem atualizar nada no celular.

### Avisos importantes sobre o plano gratuito

- **O app "dorme" sem uso:** no plano gratuito, depois de ~15 minutos sem
  visitas, o serviço pausa. A primeira visita depois disso demora de 30 a 60
  segundos para carregar; as seguintes são rápidas.
- **Os dados podem ser apagados a cada publicação:** o plano gratuito não tem
  disco permanente, então o `data.json` (contas e anúncios) pode ser zerado
  quando o app é republicado ou reiniciado. Para uso sério e contínuo,
  vale migrar para um plano com disco persistente ou um banco de dados
  (ex.: o disco do Render, ou Postgres gratuito em outro serviço). Para
  testar com o batalhão, o gratuito já serve.
- **Senha:** as senhas são guardadas com hash (scrypt), nunca em texto puro.
  Mesmo assim, oriente o pessoal a usar uma senha só para este app.

## Estrutura dos arquivos

```
permuta-batalhao-app/
├── server.js        # servidor (Node + Express): contas, anúncios, propostas
├── package.json     # dependência única: express; script start
├── public/
│   ├── index.html   # telas (entrada, abas, formulário)
│   ├── style.css    # visual mobile-first
│   └── app.js       # lógica da tela
├── data.json        # criado na primeira execução (não vai para o GitHub)
└── README.md        # este arquivo
```

## Como funciona por dentro (resumo)

- Cadastro com nome, matrícula e senha; login com sessão por cookie.
- Anúncios compartilhados: o que um posta, todos veem, ordenados por data,
  com filtro por turno e busca por nome/observação.
- Aceitar pelo preço anunciado fecha a permuta; negociar envia contraproposta
  e o dono aceita (fecha) ou recusa.
- Persistência em arquivo JSON com escrita atômica — sem banco de dados
  para instalar ou compilar.
