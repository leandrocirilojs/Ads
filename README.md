# ADS Estudos + Sala RA

App de estudos para alunos de **ADS (Análise e Desenvolvimento de Sistemas)** com uma **sala virtual 3D / realidade aumentada** onde os alunos interagem uns com os outros: avatares com nome, chat de texto e lousa compartilhada para desenhar juntos.

É um site **100% estático** (HTML, CSS e JavaScript puros, sem build e sem servidor próprio), feito para publicar no **GitHub Pages** de graça.

## O que tem no app

### Estudos e trabalhos
- **Painel** com trabalhos pendentes, atrasados, que vencem em 7 dias e tempo de estudo da semana.
- **Disciplinas** editáveis (já vêm 5 modelos de ADS: Projeto de Software, Programação, Banco de Dados, Estrutura de Dados e Engenharia de Software — ajuste para as suas).
- **Trabalhos** com prazo, prioridade, status (a fazer / fazendo / em revisão / entregue), roteiro, checklist de etapas, busca e filtros.
- **Pomodoro** (15/25/50 min) que registra a sessão de estudo automaticamente ao terminar, mais registro manual de sessões.
- **Flashcards** de revisão por disciplina (pergunta/resposta, "já sei" / "preciso revisar").
- **Anotações e trechos de código/SQL** com busca, copiar e fixar.
- **Calculadora de média** ponderada, com "quanto preciso tirar" para alcançar a média desejada.

Os dados de estudo ficam salvos no **localStorage do navegador** de cada aluno. Nenhum prazo, nota ou trabalho vem inventado.

### Sala RA (sala virtual da turma)
- Sala de aula **3D** (Three.js) com lousa, mesas, cadeiras, janelas e avatares coloridos com o nome de cada aluno.
- Movimentação com **WASD/setas** no computador e **botões na tela** no celular; arrastar gira a câmera.
- **Interação real entre alunos sem backend**: um aluno cria a sala e recebe um **código de 6 caracteres**; os colegas entram com o código (ou por link `?sala=CODIGO`). A conexão é direta entre os navegadores via **WebRTC (PeerJS)**.
- Sincroniza em tempo real: **presença** (quem entrou/saiu), **posição dos avatares**, **chat de texto** e **lousa compartilhada** (o desenho aparece para todos, inclusive na lousa da sala 3D).
- **Modo solo** para testar a sala sem conexão, com colegas de simulação claramente identificados.
- Limite de **12 alunos** por sala, com mensagens de erro claras (código inválido, sala cheia, sala offline, serviço de conexão indisponível).

## Como subir no GitHub (passo a passo)

1. Crie uma conta no [github.com](https://github.com), se ainda não tiver.
2. Clique em **New repository**, dê um nome (ex.: `ads-estudos-ra`), deixe como **Public** e clique em **Create repository**.
3. Na página do repositório vazio, clique em **uploading an existing file**.
4. Extraia o ZIP do projeto e arraste **o conteúdo da pasta** (o `index.html` precisa ficar na raiz do repositório, junto com `css/`, `js/` e `README.md`).
5. Clique em **Commit changes**.

> Alternativa com Git no terminal:
> ```bash
> git init
> git add .
> git commit -m "ADS Estudos + Sala RA"
> git branch -M main
> git remote add origin https://github.com/SEU-USUARIO/ads-estudos-ra.git
> git push -u origin main
> ```

## Como ativar o GitHub Pages

1. No repositório, vá em **Settings → Pages**.
2. Em **Build and deployment → Source**, escolha **GitHub Actions** (este projeto já traz o workflow `.github/workflows/pages.yml` pronto) — ou escolha **Deploy from a branch**, branch `main`, pasta `/ (root)`.
3. Aguarde alguns minutos. O endereço fica parecido com:
   `https://SEU-USUARIO.github.io/ads-estudos-ra/`
4. Compartilhe esse link com a turma. Pronto: funciona no celular e no computador.

> O arquivo `.nojekyll` na raiz garante que o GitHub Pages sirva os arquivos exatamente como estão.

## Como usar a sala RA com a turma

1. **Um aluno** abre a aba **Sala RA**, escreve o nome, escolhe a cor do avatar e clica em **Criar sala**.
2. Ele compartilha o **código** (ou o **link com código**) com os colegas.
3. Cada colega abre o site, vai em **Sala RA**, escreve o próprio nome, digita o código e clica em **Entrar com código**.
4. Todo mundo se vê na sala 3D, conversa no chat e desenha junto na lousa.

**Importante:** quem cria a sala é o "anfitrião" e precisa **manter a aba aberta** durante o encontro — é o navegador dele que repassa as mensagens entre os colegas. Se ele fechar, a sala acaba e basta criar outra.

## Modos de realidade aumentada (sem promessa falsa)

| Modo | O que é | Quando funciona |
| --- | --- | --- |
| **Sala 3D** | Sala virtual completa na tela, com avatares da turma. | Qualquer navegador moderno. |
| **RA (WebXR)** | Realidade aumentada de verdade: a sala em miniatura aparece no ambiente real, rastreada pelo aparelho. Botão **"Entrar em RA (WebXR)"**. | Só em aparelhos/navegadores com suporte a WebXR `immersive-ar` (ex.: Chrome no Android com ARCore). iPhone/Safari geralmente **não** suporta. |
| **Modo câmera** | A sala 3D é **sobreposta** à imagem da câmera. Não é RA completa (não rastreia o ambiente), mas dá a sensação de ver a turma "no seu quarto". | Navegadores com acesso à câmera. |

Câmera e WebXR exigem **HTTPS** (o GitHub Pages já é HTTPS) ou `localhost`. Abrindo o `index.html` direto do arquivo (`file://`), a câmera e a RA não funcionam — publique no Pages ou rode um servidor local.

## Arquitetura

```
index.html                  Estrutura da página (abas e formulários)
css/styles.css              Estilos (mobile primeiro)
js/app.js                   App de estudos + localStorage
js/protocol.js              Regras puras da sala (código, validações, repasse)
js/room3d.js                Sala 3D (Three.js), avatares, câmera e WebXR
js/peer-room.js             Rede entre alunos (PeerJS/WebRTC), chat e lousa
.github/workflows/pages.yml Publicação automática no GitHub Pages
```

- **Three.js** e **PeerJS** são carregados por CDN pública; não há dependências pagas nem chaves/segredos no código.
- O PeerJS usa a nuvem pública dele **só para apresentar os navegadores** (sinalização). Depois, chat, posições e desenhos trafegam **direto entre os alunos** (WebRTC).
- Na sala só trafegam: nome escolhido pelo aluno, cor do avatar, posição, mensagens do chat e traços da lousa. Nada de dados pessoais.

## Limitações honestas

- **Sem servidor próprio**, a sala depende do anfitrião com a aba aberta e de redes que permitam WebRTC. Em algumas redes (escola/empresa com firewall rígido), a conexão direta pode falhar — nesse caso, tentem outra rede (ex.: dados móveis) ou outro aluno como anfitrião.
- A nuvem pública de sinalização do PeerJS é gratuita e compartilhada: pode ficar lenta ou fora do ar de vez em quando. O app avisa e oferece o modo solo.
- Os dados de estudo são **por navegador/aparelho** (localStorage): não sincronizam entre celular e computador, e limpar os dados do navegador apaga tudo.
- WebXR/RA de verdade depende do aparelho (ver tabela acima). O modo câmera é só sobreposição.
- Chat e lousa **não ficam salvos**: quem entra depois vê os desenhos atuais da lousa, mas não o histórico do chat.

## Rodando localmente (para desenvolver)

```bash
# na pasta do projeto
python3 -m http.server 8000
# abra http://localhost:8000
```

Em `localhost`, câmera e WebXR também são permitidos pelo navegador.

## Próximos passos (ideias)

- Áudio/voz na sala (WebRTC já suporta; falta a interface).
- Salvar/exportar backup dos dados de estudo em JSON.
- Salas por disciplina com código fixo e lista de presença exportável.
- Servidor próprio de sinalização (PeerServer) para não depender da nuvem pública.
- PWA instalável com ícone e uso offline do app de estudos.

---

Feito para estudar junto: cada aluno publica a sua cópia, cria a sala e chama a turma pelo código. Bons estudos!
