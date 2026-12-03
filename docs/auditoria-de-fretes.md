# Auditoria de fretes

A tela **Auditoria de fretes** (menu → Fretes) confere sozinha os CT-es, as faturas e os boletos de frete. Ela mostra cada cobrança que foge do combinado, com a diferença em R$.

## Como os documentos chegam

| Forma | O que entra | Precisa configurar |
|---|---|---|
| Arrastar arquivos na tela | XML de CT-e e de NF-e, PDF de fatura, boleto e DACTE, ZIP com vários arquivos | Nada |
| Digitar | Fatura (número, valor e CT-es) ou boleto (linha digitável) | Nada |
| Caixa de e-mail (a cada hora) | Anexos XML, PDF e ZIP dos e-mails de frete que chegarem | `FRETES_IMAP_*` |

Um arquivo enviado duas vezes é ignorado na segunda. Se nada for aproveitado do arquivo (erro ou PDF não reconhecido), ele pode ser enviado de novo.

### Leitura de PDF

Os PDFs são lidos pelo próprio servidor, sem serviço pago. O texto do PDF é extraído e o sistema procura:
- **Boleto:** a linha digitável. Valor e vencimento saem dela, de forma exata, e os dígitos verificadores são conferidos. Beneficiário e CNPJ são lidos do texto.
- **Fatura:** número, emissão, vencimento, valor total, transportadora (pelo CNPJ) e cada CT-e cobrado com seu valor (por "CT-e 12345", "CTRC 12345" ou pela chave de 44 números).
- **DACTE:** a chave de acesso. O DACTE só é usado para avisar se falta o XML, porque o XML traz os dados completos.

Quando algum dado não é encontrado, o resultado do envio mostra "confira", e a fatura pode ser corrigida na tela. PDFs escaneados (foto, sem texto) precisam ser digitados.

Opcional: com `ANTHROPIC_API_KEY` configurada, a leitura passa a usar IA, que entende qualquer formato e também separa as cobranças avulsas da fatura. A leitura própria continua como reserva.

## O que é conferido

**CT-e**
- **Taxa extra:** componente que não é frete peso, ad valorem, GRIS, pedágio, despacho ou imposto (TDE, reentrega, estadia, agendamento...) e que não está na lista de taxas aceitas da transportadora.
- **Acima da tabela:** frete maior que o calculado pela tabela combinada, passando da tolerância.
- **Peso:** peso do CT-e maior que o peso bruto das NF-es (quando os XMLs das notas foram enviados).
- **Valor da mercadoria:** valor no CT-e maior que o das notas, o que infla o ad valorem e o GRIS.
- **Duplicidade:** a mesma NF-e em dois CT-es da mesma transportadora.
- **CT-e complementar:** cobrança adicional sobre um CT-e já emitido.
- **Tomador:** frete em que a Pietrobon não é a tomadora (frete FOB do cliente).

**Fatura**
- O valor é maior que a soma dos CT-es e das cobranças avulsas.
- Um CT-e cobrado não chegou ao sistema.
- Um CT-e cancelado foi cobrado (o cancelamento entra pelo XML do evento, por e-mail ou envio na tela).
- O mesmo CT-e aparece em duas faturas.
- Um CT-e foi cobrado por valor maior que o do próprio CT-e.
- Há cobranças avulsas fora dos CT-es (estadia, armazenagem...).

**Fatura de agente de carga / numerário (frete internacional)**
- Lida a partir de PDFs com tabela de taxas (taxa, moeda, valor, câmbio, valor em R$) cuja soma bate com o total, emitidos por outra empresa com CNPJ. Exemplo: Syndex.
- Cada taxa é conferida contra as **taxas aceitas** do agente, com valor máximo em R$ ou em USD/EUR. Taxa nova ou acima do máximo vira alerta. Enquanto o agente não tiver nenhuma taxa cadastrada, aparece um único aviso listando as taxas cobradas.
- **Câmbio:** o fator usado na fatura é comparado com a PTAX de venda do Banco Central. A referência é a maior entre a PTAX do dia da fatura e a do dia útil anterior, porque a fatura pode ter sido emitida antes do fechamento (por volta das 13h). Acima da tolerância (padrão 3%, variável `FRETES_TOLERANCIA_CAMBIO_PCT`), vira alerta com a diferença em R$.
- **Mesmo embarque:** duas faturas do mesmo agente com o mesmo BL (ou processo) geram aviso de possível cobrança repetida.

**Boleto**
- Os dígitos verificadores da linha digitável não conferem (erro ou adulteração).
- O valor impresso é diferente do valor do código de barras.
- O boleto não tem fatura, ou o valor ou o vencimento são diferentes do da fatura.
- O beneficiário não é a transportadora, o que pode indicar fraude ou cobrança cedida a um banco.
- Existe mais de um boleto para a mesma fatura.

Cada divergência pode ficar **aberta**, **contestada** ou **aceita**. Quando o problema some (por exemplo, a transportadora manda o CT-e corrigido), ela vira **resolvida** sozinha.

Não há alerta por e-mail ou notificação: as divergências aparecem só na tela. Os e-mails do Hub só vão para export@, export2@, export3@ e joaoantonio@pietrobon.com.br (lista fixa em `src/servicos/notificacoes.js`).

## Tabelas de frete

Ficam em **Fretes → Transportadoras e tabelas**. Cada linha da tabela diz onde vale e quanto custa:

- **Onde vale:** UF e cidade de origem e destino, e faixa de peso. Campo em branco vale para qualquer valor. Se mais de uma linha servir, vale a mais específica.
- **Quanto custa:** maior entre (peso cobrado × R$/kg + valor fixo) e o frete mínimo; mais ad valorem % e GRIS % sobre o valor da mercadoria; mais pedágio por fração de 100 kg; mais taxa de despacho. Depois soma o ICMS por dentro, a não ser que a tabela já inclua o imposto.
- **Tolerância:** quanto o CT-e pode passar do calculado sem gerar alerta. O padrão é 2%.

Filiais com o mesmo CNPJ raiz (os 8 primeiros números) contam como a mesma transportadora.

## Variáveis no Railway (serviço `export` → Variables)

| Variável | Para quê | Exemplo |
|---|---|---|
| `ANTHROPIC_API_KEY` | (opcional, pago) leitura de PDF com IA | `sk-ant-...` |
| `ANTHROPIC_MODEL` | (opcional) modelo usado na leitura | `claude-sonnet-5-5` |
| `PIETROBON_CNPJ` | (opcional) CNPJ da Pietrobon, só números. Padrão: 97580260000115 | `97580260000115` |
| `FRETES_IMAP_HOST` | Servidor IMAP do e-mail de fretes | `imap.gmail.com` |
| `FRETES_IMAP_PORTA` | (opcional) porta | `993` |
| `FRETES_IMAP_USUARIO` | E-mail | `fretes.pietrobon@gmail.com` |
| `FRETES_IMAP_SENHA` | Senha de app do e-mail | `abcd efgh ijkl mnop` |
| `FRETES_IMAP_PASTA` | (opcional) pasta lida | `INBOX` |
| `FRETES_TOLERANCIA_CAMBIO_PCT` | (opcional) quanto o câmbio da fatura pode passar da PTAX sem alerta. Padrão: 3 | `2` |
| `FRETES_IMAP_DIAS` | (opcional) quantos dias para trás olhar na primeira leitura. Padrão: 3 | `7` |

### E-mail

Pode ser a própria caixa de trabalho (por exemplo export2@pietrobon.com.br) ou uma conta só para fretes.

- O sistema **não marca nada como lido, não move e não apaga** e-mails. Ele guarda o último e-mail visto e, a cada hora, olha só os que chegaram depois.
- Na primeira vez, olha os e-mails dos últimos 3 dias (`FRETES_IMAP_DIAS` muda isso).
- Só abre e-mails **de frete**, ou seja, os que têm anexo XML, PDF ou ZIP e mais pelo menos uma destas condições:
  - o assunto ou o nome do anexo fala em CT-e, DACTE, conhecimento, fatura, boleto, duplicata, frete ou cobrança;
  - o anexo é um XML;
  - o remetente é um e-mail (ou domínio) cadastrado na transportadora, em "Transportadoras e tabelas".
- Um PDF só vira fatura de frete se trouxer CT-e ou boleto e se o emissor tiver CNPJ e não for a própria Pietrobon. Documentos de venda (commercial invoice, proforma, packing list, pedido de exportação, com incoterm, importer ou consignee) são ignorados, a não ser que tragam uma chave de CT-e válida. As chaves de CT-e são conferidas por completo: UF, mês, CNPJ do emissor, modelo 57 e dígito verificador.
- Se mesmo assim entrar algo que não é frete, abra a fatura e clique em **Não é frete**. Ela some junto com o boleto do mesmo PDF e com a transportadora criada para ela, se não tiver mais nada.
- Conta de hospedagem com POP/IMAP (Locaweb, KingHost, HostGator etc.): use o servidor IMAP do provedor, porta 993, e o e-mail e a senha da conta. Se o Outlook usa POP, confirme que ele está configurado para "deixar uma cópia das mensagens no servidor".
- **Gmail:** crie uma "senha de app" (Conta Google → Segurança). Host `imap.gmail.com`.
- **Microsoft 365:** em geral não aceita IMAP com senha comum. Nesse caso, encaminhe os e-mails para uma conta Gmail dedicada.

## Onde está o código

- `src/servicos/fretes/`: leitura de XML, boleto, PDF (`pdf-texto.js` extrai o texto, `leitura-pdf-local.js` acha os campos) e ZIP; importação; regras e auditoria; e-mail; criação das tabelas no banco.
- `src/rotas/fretes.js`: API `/api/fretes/*`.
- `src/rotinas/fretes.js`: ciclo de hora em hora (e-mail → auditoria).
- `publico/HTML|JS/fretes/`: telas.

As tabelas do banco (`frete_*`) são criadas sozinhas quando o servidor inicia.
