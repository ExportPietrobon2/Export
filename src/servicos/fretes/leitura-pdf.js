const { lerPdfLocal } = require('./leitura-pdf-local')

const CHAVE_API = () => process.env.ANTHROPIC_API_KEY
const MODELO = () => process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5'

const INSTRUCOES = `Você lê documentos de frete de uma empresa brasileira (Pietrobon) para auditoria de custos.
O PDF anexo pode conter uma ou mais destas coisas: fatura de frete, boleto bancário, DACTE (representação impressa de CT-e), invoice de frete internacional, ou outro documento.
Responda SOMENTE com um JSON válido, sem texto antes ou depois, neste formato:
{
  "documentos": [
    {
      "tipo": "fatura",
      "numero": "número da fatura/duplicata/invoice",
      "data_emissao": "AAAA-MM-DD ou null",
      "data_vencimento": "AAAA-MM-DD ou null",
      "valor_total": 0.00,
      "moeda": "BRL",
      "emitente_nome": "transportadora ou agente que cobra",
      "emitente_cnpj": "somente números ou null",
      "ctes": [ { "numero": "número do CT-e", "chave": "44 dígitos ou null", "valor": 0.00 } ],
      "outras_cobrancas": [ { "descricao": "texto", "valor": 0.00 } ]
    },
    {
      "tipo": "boleto",
      "linha_digitavel": "somente os 47 números",
      "valor": 0.00,
      "data_vencimento": "AAAA-MM-DD ou null",
      "beneficiario_nome": "texto ou null",
      "beneficiario_cnpj": "somente números ou null",
      "pagador_cnpj": "somente números ou null",
      "numero_documento": "número do documento/nosso número ou null"
    },
    { "tipo": "dacte", "chave": "44 dígitos", "numero": "número do CT-e", "valor": 0.00 },
    { "tipo": "outro", "descricao": "o que é o documento" }
  ]
}
Regras:
- Valores como número com ponto decimal (1234.56), nunca texto.
- Em "ctes", liste TODOS os conhecimentos/CT-es cobrados na fatura, com o valor de cada um.
- Em "outras_cobrancas", liste valores cobrados na fatura que não sejam de um CT-e específico (taxas, multas, juros, estadias, armazenagem, despesas avulsas). Não repita os CT-es.
- Se a fatura e o boleto estiverem no mesmo PDF, devolva os dois documentos.
- Copie a linha digitável exatamente como impressa, só os números. Não invente números.
- Se um campo não existir, use null. Para invoices em moeda estrangeira, informe a moeda (USD, EUR...).`

function extrairJson(texto) {
  const limpo = String(texto || '')
    .replace(/```json|```/g, '')
    .trim()
  const ini = limpo.indexOf('{')
  const fim = limpo.lastIndexOf('}')
  if (ini < 0 || fim < ini) throw new Error('A leitura do PDF não devolveu dados.')
  return JSON.parse(limpo.slice(ini, fim + 1))
}

function pdfDisponivel() {
  return true
}

function leituraComIa() {
  return !!CHAVE_API()
}

async function lerPdf(base64, nomeArquivo, buffer) {
  if (CHAVE_API()) {
    try {
      return await lerPdfComIa(base64)
    } catch (e) {
      console.error('Leitura de PDF com IA falhou, usando leitura local:', e.message)
    }
  }
  return lerPdfLocal(buffer || Buffer.from(base64, 'base64'), nomeArquivo)
}

async function lerPdfComIa(base64) {
  const resposta = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': CHAVE_API(),
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      model: MODELO(),
      max_tokens: 8000,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64 } },
            { type: 'text', text: INSTRUCOES }
          ]
        }
      ]
    })
  })
  if (!resposta.ok) {
    const txt = await resposta.text().catch(() => '')
    throw new Error(`Falha ao ler o PDF (API ${resposta.status}). ${txt.slice(0, 200)}`)
  }
  const json = await resposta.json()
  const texto = (json.content || [])
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('')
  const dados = extrairJson(texto)
  return Array.isArray(dados.documentos) ? dados.documentos : []
}

module.exports = { lerPdf, pdfDisponivel, leituraComIa, extrairJson }
