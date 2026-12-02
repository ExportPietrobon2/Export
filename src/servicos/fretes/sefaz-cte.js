const https = require('https')
const zlib = require('zlib')
const { bloco, texto } = require('./xml')
const { lerCte } = require('./leitura-xml')
const { raizCnpj } = require('./regras')
const { processarArquivo } = require('./importacao')
const { lerConfig, gravarConfig } = require('./estrutura')

const URL_PRODUCAO = 'https://www1.cte.fazenda.gov.br/CTeDistribuicaoDFe/CTeDistribuicaoDFe.asmx'
const ACAO = 'http://www.portalfiscal.inf.br/cte/wsdl/CTeDistribuicaoDFe/cteDistDFeInteresse'
const UMA_HORA = 60 * 60 * 1000
const MAX_LOTES_POR_EXECUCAO = 20

const doBase64 = (v) => (v ? Buffer.from(String(v).replace(/\s/g, ''), 'base64') : null)

function configuracaoSefaz() {
  const cnpj = String(process.env.PIETROBON_CNPJ || '').replace(/\D/g, '')
  const pfx = doBase64(process.env.CERTIFICADO_A1_BASE64)
  const certPem = doBase64(process.env.CERTIFICADO_PEM_BASE64)
  const chavePem = doBase64(process.env.CERTIFICADO_CHAVE_PEM_BASE64)
  if (cnpj.length !== 14 || (!pfx && !(certPem && chavePem))) return null
  return {
    cnpj,
    uf: String(process.env.SEFAZ_UF_CODIGO || '41'),
    ambiente: process.env.SEFAZ_AMBIENTE === 'homologacao' ? '2' : '1',
    url: process.env.SEFAZ_CTE_URL || URL_PRODUCAO,
    tls: pfx
      ? { pfx, passphrase: process.env.CERTIFICADO_A1_SENHA || '' }
      : { cert: certPem, key: chavePem, passphrase: process.env.CERTIFICADO_A1_SENHA || undefined },
    ca: doBase64(process.env.SEFAZ_CA_BASE64)
  }
}

function envelope(cfg, ultNSU) {
  return `<?xml version="1.0" encoding="utf-8"?>
<soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">
<soap12:Body>
<cteDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/cte/wsdl/CTeDistribuicaoDFe">
<cteDadosMsg><distDFeInt versao="1.00" xmlns="http://www.portalfiscal.inf.br/cte"><tpAmb>${cfg.ambiente}</tpAmb><cUFAutor>${cfg.uf}</cUFAutor><CNPJ>${cfg.cnpj}</CNPJ><distNSU><ultNSU>${String(ultNSU).padStart(15, '0')}</ultNSU></distNSU></distDFeInt></cteDadosMsg>
</cteDistDFeInteresse>
</soap12:Body>
</soap12:Envelope>`
}

function chamar(cfg, corpo) {
  return new Promise((resolve, reject) => {
    const url = new URL(cfg.url)
    let agente
    try {
      agente = new https.Agent({ ...cfg.tls, ...(cfg.ca ? { ca: [cfg.ca] } : {}), keepAlive: false })
    } catch (e) {
      return reject(traduzirErroCertificado(e))
    }
    const req = https.request(
      {
        hostname: url.hostname,
        path: url.pathname,
        method: 'POST',
        agent: agente,
        timeout: 60000,
        headers: {
          'Content-Type': `application/soap+xml; charset=utf-8; action="${ACAO}"`,
          'Content-Length': Buffer.byteLength(corpo)
        }
      },
      (res) => {
        const partes = []
        res.on('data', (d) => partes.push(d))
        res.on('end', () => {
          const txt = Buffer.concat(partes).toString('utf8')
          if (res.statusCode >= 400 && !/retDistDFeInt/.test(txt)) {
            return reject(new Error(`SEFAZ respondeu HTTP ${res.statusCode}: ${txt.replace(/<[^>]+>/g, ' ').slice(0, 200)}`))
          }
          resolve(txt)
        })
      }
    )
    req.on('timeout', () => req.destroy(new Error('Tempo esgotado ao consultar a SEFAZ.')))
    req.on('error', (e) => reject(traduzirErroCertificado(e)))
    req.write(corpo)
    req.end()
  })
}

function traduzirErroCertificado(e) {
  const m = String(e && e.message)
  if (/unsupported|RC2|mac verify|PKCS12/i.test(m)) {
    return new Error(
      `Não foi possível abrir o certificado A1 (${m}). Se a senha está certa, o arquivo .pfx usa criptografia antiga: converta-o seguindo o guia docs/auditoria-de-fretes.md.`
    )
  }
  if (/unable to get local issuer|self.signed|certificate chain|UNABLE_TO_VERIFY/i.test(m)) {
    return new Error(
      `O servidor não reconheceu o certificado da SEFAZ (${m}). Configure SEFAZ_CA_BASE64 com a cadeia ICP-Brasil, conforme o guia.`
    )
  }
  return e instanceof Error ? e : new Error(m)
}

function lerResposta(xml) {
  const ret = bloco(xml, 'retDistDFeInt')
  if (!ret) throw new Error('Resposta inesperada da SEFAZ.')
  const documentos = []
  for (const m of String(ret).matchAll(/<(?:\w+:)?docZip\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?docZip>/g)) {
    const nsu = (/NSU="(\d+)"/.exec(m[1]) || [])[1]
    const schema = (/schema="([^"]+)"/.exec(m[1]) || [])[1] || ''
    try {
      documentos.push({ nsu, schema, xml: zlib.gunzipSync(Buffer.from(m[2].trim(), 'base64')).toString('utf8') })
    } catch (_) {}
  }
  return {
    status: texto(ret, 'cStat'),
    motivo: texto(ret, 'xMotivo'),
    ultNSU: texto(ret, 'ultNSU') || '0',
    maxNSU: texto(ret, 'maxNSU') || '0',
    documentos
  }
}

async function consultarSefaz({ forcar = false } = {}) {
  const cfg = configuracaoSefaz()
  if (!cfg) return { ativo: false }
  const proxima = await lerConfig('sefaz_proxima_consulta')
  if (!forcar && proxima && Date.now() < Date.parse(proxima)) {
    return { ativo: true, aguardando: true, proxima }
  }
  if (forcar && proxima && Date.now() < Date.parse(proxima)) {
    return { ativo: true, aguardando: true, proxima, aviso: 'A SEFAZ só permite nova consulta depois desse horário.' }
  }

  let ultNSU = (await lerConfig('sefaz_ult_nsu')) || '0'
  const resumo = { ativo: true, lotes: 0, documentos: 0, importados: 0, ignorados: 0, erros: [] }
  try {
    for (let i = 0; i < MAX_LOTES_POR_EXECUCAO; i++) {
      const r = lerResposta(await chamar(cfg, envelope(cfg, ultNSU)))
      resumo.lotes++
      resumo.status = `${r.status} - ${r.motivo}`
      if (r.status === '656') {
        await gravarConfig('sefaz_proxima_consulta', new Date(Date.now() + UMA_HORA).toISOString())
        break
      }
      if (r.status !== '138' && r.status !== '137') throw new Error(`SEFAZ: ${r.status} - ${r.motivo}`)
      for (const d of r.documentos) {
        resumo.documentos++
        if (!/procCTe|procEventoCTe|cteProc/i.test(d.schema + d.xml.slice(0, 200))) {
          resumo.ignorados++
          continue
        }
        if (/procCTe|cteProc/i.test(d.schema)) {
          try {
            const c = lerCte(d.xml)
            if (c.tomador && c.tomador.cnpj && raizCnpj(c.tomador.cnpj) !== raizCnpj(cfg.cnpj)) {
              resumo.ignorados++
              continue
            }
          } catch (_) {}
        }
        try {
          const res = await processarArquivo({ nome: `sefaz-nsu-${d.nsu}.xml`, buffer: Buffer.from(d.xml, 'utf8'), origem: 'sefaz' })
          resumo.importados += res.resultados.filter((x) => x.novo).length
        } catch (e) {
          resumo.erros.push(`NSU ${d.nsu}: ${e.message}`)
        }
      }
      ultNSU = r.ultNSU
      await gravarConfig('sefaz_ult_nsu', ultNSU)
      if (r.status === '137' || Number(r.ultNSU) >= Number(r.maxNSU)) {
        await gravarConfig('sefaz_proxima_consulta', new Date(Date.now() + UMA_HORA + 60000).toISOString())
        break
      }
    }
    await gravarConfig('sefaz_ultimo_erro', '')
  } catch (e) {
    await gravarConfig('sefaz_ultimo_erro', e.message)
    await gravarConfig('sefaz_proxima_consulta', new Date(Date.now() + UMA_HORA).toISOString())
    resumo.erros.push(e.message)
  }
  await gravarConfig('sefaz_ultima_execucao', new Date().toISOString())
  await gravarConfig('sefaz_ultimo_resultado', JSON.stringify(resumo))
  return resumo
}

module.exports = { consultarSefaz, configuracaoSefaz, lerResposta, envelope }
