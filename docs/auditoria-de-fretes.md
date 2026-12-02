# Auditoria de fretes

A tela **Auditoria de fretes** (menu → Fretes) confere sozinha os CT-es, as faturas e os boletos de frete. Ela mostra cada cobrança que foge do combinado, com a diferença em R$.

## Como os documentos chegam

| Forma | O que entra | Precisa configurar |
|---|---|---|
| Arrastar arquivos na tela | XML de CT-e e de NF-e, PDF de fatura e boleto, ZIP com vários arquivos | Nada (para PDF: `ANTHROPIC_API_KEY`) |
| Digitar | Fatura (número, valor e CT-es) ou boleto (linha digitável) | Nada |
| Caixa de e-mail (a cada hora) | Anexos XML, PDF e ZIP dos e-mails não lidos | `FRETES_IMAP_*` |
| SEFAZ (a cada hora) | Todos os CT-es em que a Pietrobon é tomadora | `PIETROBON_CNPJ` + certificado A1 |

Um arquivo enviado duas vezes é ignorado na segunda. Se a leitura der erro, o arquivo pode ser enviado de novo.

## O que é conferido

**CT-e**
- **Taxa extra:** componente que não é frete peso, ad valorem, GRIS, pedágio, despacho ou imposto (TDE, reentrega, estadia, agendamento...) e que não está na lista de taxas aceitas da transportadora.
- **Acima da tabela:** frete maior que o calculado pela tabela combinada, passando da tolerância.
- **Peso:** peso do CT-e maior que o peso bruto das NF-es (quando os XMLs das notas foram enviados).
- **Valor da mercadoria:** valor no CT-e maior que o das notas, o que infla o ad valorem e o GRIS.
- **Duplicidade:** a mesma NF-e em dois CT-es da mesma transportadora.
- **CT-e complementar:** cobrança adicional sobre um CT-e já emitido.
- **Tomador:** frete em que a Pietrobon não é a tomadora (frete FOB do cliente). Só é conferido se `PIETROBON_CNPJ` estiver configurado.

**Fatura**
- O valor é maior que a soma dos CT-es e das cobranças avulsas.
- Um CT-e cobrado não chegou ao sistema.
- Um CT-e cancelado na SEFAZ foi cobrado.
- O mesmo CT-e aparece em duas faturas.
- Um CT-e foi cobrado por valor maior que o do próprio CT-e.
- Há cobranças avulsas fora dos CT-es (estadia, armazenagem...).

**Boleto**
- Os dígitos verificadores da linha digitável não conferem (erro ou adulteração).
- O valor impresso é diferente do valor do código de barras.
- O boleto não tem fatura, ou o valor ou o vencimento são diferentes do da fatura.
- O beneficiário não é a transportadora, o que pode indicar fraude ou cobrança cedida a um banco.
- Existe mais de um boleto para a mesma fatura.

Cada divergência pode ficar **aberta**, **contestada** ou **aceita**. Quando o problema some (por exemplo, a transportadora manda o CT-e corrigido), ela vira **resolvida** sozinha.

Entre 8h e 19h, uma vez por dia, as divergências novas são enviadas por e-mail (Brevo) e por notificação push.

## Tabelas de frete

Ficam em **Fretes → Transportadoras e tabelas**. Cada linha da tabela diz onde vale e quanto custa:

- **Onde vale:** UF e cidade de origem e destino, e faixa de peso. Campo em branco vale para qualquer valor. Se mais de uma linha servir, vale a mais específica.
- **Quanto custa:** maior entre (peso cobrado × R$/kg + valor fixo) e o frete mínimo; mais ad valorem % e GRIS % sobre o valor da mercadoria; mais pedágio por fração de 100 kg; mais taxa de despacho. Depois soma o ICMS por dentro, a não ser que a tabela já inclua o imposto.
- **Tolerância:** quanto o CT-e pode passar do calculado sem gerar alerta. O padrão é 2%.

Filiais com o mesmo CNPJ raiz (os 8 primeiros números) contam como a mesma transportadora.

## Variáveis no Railway (serviço `export` → Variables)

| Variável | Para quê | Exemplo |
|---|---|---|
| `ANTHROPIC_API_KEY` | Ler faturas e boletos em PDF | `sk-ant-...` |
| `ANTHROPIC_MODEL` | (opcional) modelo usado na leitura | `claude-sonnet-5-5` |
| `PIETROBON_CNPJ` | CNPJ da Pietrobon, só números | `76543210000155` |
| `FRETES_IMAP_HOST` | Servidor IMAP do e-mail de fretes | `imap.gmail.com` |
| `FRETES_IMAP_PORTA` | (opcional) porta | `993` |
| `FRETES_IMAP_USUARIO` | E-mail | `fretes.pietrobon@gmail.com` |
| `FRETES_IMAP_SENHA` | Senha de app do e-mail | `abcd efgh ijkl mnop` |
| `FRETES_IMAP_PASTA` | (opcional) pasta lida | `INBOX` |
| `FRETES_IMAP_PASTA_LIDOS` | (opcional) pasta para onde mover os e-mails já lidos | `Processados` |
| `CERTIFICADO_A1_BASE64` | Certificado A1 (.pfx) em base64 | (texto longo) |
| `CERTIFICADO_A1_SENHA` | Senha do certificado | |
| `SEFAZ_UF_CODIGO` | (opcional) código IBGE da UF da Pietrobon | `41` (PR) |
| `MODO_TESTE` | Já existe no Hub. Enquanto não for `false`, os e-mails vão só para o e-mail de teste | `false` |

### E-mail

- Use uma conta só para fretes e peça às transportadoras que mandem CT-e, fatura e boleto para ela. Outra opção é criar uma regra que encaminhe esses e-mails para a conta.
- **Gmail:** ative a verificação em duas etapas e crie uma "senha de app" (Conta Google → Segurança → Senhas de app). Host `imap.gmail.com`.
- **Microsoft 365 / Outlook corporativo:** em geral não aceita IMAP com senha comum. A saída mais simples é encaminhar os e-mails para uma conta Gmail dedicada.

### Certificado A1 (Windows / PowerShell)

Para gerar o texto em base64 e copiá-lo para a área de transferência:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\caminho\certificado.pfx")) | Set-Clipboard
```

Depois cole esse texto em `CERTIFICADO_A1_BASE64`.

Se a tela Automação mostrar o erro "criptografia antiga", converta o certificado com o OpenSSL (vem junto com o Git for Windows, em `C:\Program Files\Git\usr\bin\openssl.exe`):

```bash
openssl pkcs12 -in certificado.pfx -nodes -legacy -out temp.pem
openssl pkcs12 -export -in temp.pem -out certificado-novo.pfx -certpbe AES-256-CBC -keypbe AES-256-CBC -macalg sha256
```

Use o `certificado-novo.pfx` e apague o `temp.pem` em seguida, porque ele contém a chave privada sem senha.

Se aparecer erro de "certificado da SEFAZ não reconhecido", gere em base64 a cadeia de certificados ICP-Brasil (arquivo .pem da AC Raiz e das intermediárias) e configure em `SEFAZ_CA_BASE64`.

### Regras da SEFAZ

A consulta segue as regras de uso da SEFAZ: quando a resposta é "nenhum documento novo", a próxima consulta só acontece uma hora depois. O botão "Buscar agora" respeita esse intervalo. Isso evita bloqueio por consumo indevido.

## Onde está o código

- `src/servicos/fretes/`: leitura de XML, boleto, PDF e ZIP; importação; regras e auditoria; e-mail; SEFAZ; criação das tabelas no banco.
- `src/rotas/fretes.js`: API `/api/fretes/*`.
- `src/rotinas/fretes.js`: ciclo de hora em hora (e-mail → SEFAZ → auditoria → alerta diário).
- `publico/HTML|JS/fretes/`: telas.

As tabelas do banco (`frete_*`) são criadas sozinhas quando o servidor inicia.
