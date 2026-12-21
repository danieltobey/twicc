Um worktree é uma segunda cópia de trabalho do mesmo repositório, em um
**branch diferente** e em sua **própria pasta**, que compartilha o histórico do repositório. Ele
permite que você ou um agente trabalhe em um branch de funcionalidade sem alterar seu
checkout principal.

No TwiCC, um worktree aparece como um [projeto](help/projects) **próprio**,
vinculado automaticamente ao repositório principal. Suas sessões, seu custo e sua atividade **são reunidos na visualização do
projeto principal**, para você ver tudo junto.

### Onde os worktrees são criados

A configuração de **diretório de worktree** define onde o TwiCC cria novos worktrees
e preenche o caminho quando você cria um. A configuração global é um **template**
com placeholders resolvidos para cada projeto: `{git_root}` (sua raiz git),
`{project_name}` (seu nome, ou o nome da pasta se não tiver nome) e `{project_basedir}`
(o nome da pasta). Assim, `{git_root}/.worktrees` mantém os worktrees dentro de cada repositório,
enquanto `/home/me/worktrees/{project_name}` reúne todos no mesmo local. Cada
projeto pode substituir essa configuração com seu próprio caminho absoluto. Defina o template global em
**Configurações → Projetos**. Defina o caminho de um projeto no diálogo de edição dele.

### Criar um worktree

Você cria um worktree ao iniciar uma nova sessão nele. No menu **Nova sessão**,
cada linha de projeto tem um botão de worktree à direita, com um branch e um
**+**. Clique nele para abrir o diálogo de worktree. O botão só aparece para
projetos que são repositórios git.

No diálogo:

- **Novo worktree** — o TwiCC cria o worktree e seu branch no
  local escolhido.
- **Worktree existente** — adote um worktree que já existe no disco, mas que o TwiCC ainda
  não conhece, na aba "Worktree existente".

Em ambos os casos, você pode iniciar imediatamente um rascunho de sessão no novo worktree.

### Limpar

**Arquivar** oculta um worktree no seletor de projetos e nos menus Nova sessão.
Os arquivos permanecem no disco.

Abra **Worktrees** logo abaixo de **Artefatos** na barra lateral esquerda.
Escolha um repositório e selecione **Atualizar** para ver a lista atual.
A URL guarda o repositório escolhido. A lista inclui cópias criadas fora do
TwiCC e projetos arquivados. Busque por branch ou caminho, filtre por status
ou ordene por branch, status ou última atividade de conversa visível.

Abra **Detalhes da revisão** para ver marcadores de operação do Git,
problemas de inspeção e uma amostra de caminhos alterados. Caminhos
provavelmente gerados e dados locais de desenvolvimento são marcados
separadamente. As verificações de remoção continuam valendo.

**Conversar com o agente** abre um rascunho editável e não enviado para
uma revisão somente leitura nessa cópia. O TwiCC pode registrar uma cópia
externa e pede confirmação antes de desarquivar um projeto. A cópia precisa
continuar existindo e corresponder à lista.

Quando a cópia puder ser removida, **Remover worktree** exibe seu caminho e
branch antes da confirmação. Feche primeiro os editores e as ferramentas
externas que usam a pasta. O TwiCC verifica novamente a cópia e remove a pasta.
O branch, os commits e o histórico das conversas permanecem disponíveis.
