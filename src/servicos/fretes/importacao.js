const crypto = require('crypto')
const { banco } = require('../../config/banco')
const { identificarXml, lerCte, lerNfe, lerEventoCte, somenteDigitos } = require('./leitura-xml')
const { lerBoleto } = require('./boleto')
const { lerPdf } = require('./leitura-pdf')
const { lerZip } = require('./zip')
const { norm, raizCnpj, arred } = require('./regras')
const { lerConfig, gravarConfig } = require('./estrutura')
const { cambioReferencia } = require('./ptax')

const TAMANHO_MAXIMO = 15 * 1024 * 1024

const dataOuNulo = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10)) ? String(v).slice(0, 10) : null)
const numeroOuNulo = (v) => {
  if (v == null || v === '') return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const s = String(v).trim().replace(/^R\$\s*/, '')
  let n
  if (s.includes(',')) n = Number(s.replace(/\./g, '').replace(',', '.'))
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) n = Number(s.replace(/\./g, ''))
  else n = Number(s)
  return Number.isFinite(n) ? n : null
}
const numeroCte = (v) => {
  const d = somenteDigitos(v)
  return d ? String(Number(d)) : null
}

async function garantirTransportadora({ cnpj, nome }) {
  const doc = somenteDigitos(cnpj)
  const raiz = doc.length === 14 ? raizCnpj(doc) : null
  if (raiz) {
    const [[t]] = await banco.query('SELECT id, nome FROM frete_transportadoras WHERE cnpj_raiz = ?', [raiz])
    if (t) return t.id
  }
  const n = norm(nome)
  if (n.length >= 4) {
    const [todas] = await banco.query('SELECT id, nome, cnpj_raiz FROM frete_transportadoras')
    const achada = todas.find((t) => {
      const tn = norm(t.nome)
      return tn === n || (tn.length >= 6 && n.length >= 6 && (tn.includes(n) || n.includes(tn)))
    })
    if (achada) {
      if (raiz && !achada.cnpj_raiz) {
        await banco.query('UPDATE frete_transportadoras SET cnpj = ?, cnpj_raiz = ? WHERE id = ?', [doc, raiz, achada.id])
      }
      if (!raiz || !achada.cnpj_raiz || achada.cnpj_raiz === raiz) return achada.id
    }
  }
  if (!raiz && n.length < 2) return null
  const [r] = await banco.query('INSERT INTO frete_transportadoras (nome, cnpj, cnpj_raiz, ativo) VALUES (?, ?, ?, 1)', [
    String(nome || `CNPJ ${doc}`).trim().slice(0, 200),
    doc || null,
    raiz
  ])
  return r.insertId
}

async function gravarCte(xml, origem, anexoId) {
  const c = lerCte(xml)
  const transportadoraId = await garantirTransportadora({ cnpj: c.emitente.cnpj, nome: c.emitente.fantasia || c.emitente.nome })
  const canceladoAntes = await lerConfig(`cancelado:${c.chave}`)
  const campos = {
    numero: c.numero,
    serie: c.serie,
    tipo: c.tipo,
    chave_referenciada: c.chave_referenciada,
    emissao: c.emissao,
    transportadora_id: transportadoraId,
    emitente_cnpj: c.emitente.cnpj,
    emitente_nome: c.emitente.nome,
    tomador_cnpj: c.tomador ? c.tomador.cnpj : null,
    tomador_nome: c.tomador ? c.tomador.nome : null,
    remetente_nome: c.remetente.nome,
    destinatario_nome: c.destinatario.nome,
    uf_inicio: c.uf_inicio,
    municipio_inicio: c.municipio_inicio,
    uf_fim: c.uf_fim,
    municipio_fim: c.municipio_fim,
    peso_real: c.peso_real,
    peso_cubado: c.peso_cubado,
    peso_taxado: c.peso_taxado,
    valor_carga: c.valor_carga,
    valor_total: c.valor_total,
    valor_receber: c.valor_receber,
    icms_aliquota: c.icms_aliquota,
    icms_valor: c.icms_valor,
    componentes: JSON.stringify(c.componentes),
    nfes: JSON.stringify(c.nfes),
    xml
  }
  const [[existe]] = await banco.query('SELECT id FROM frete_ctes WHERE chave = ?', [c.chave])
  if (existe) {
    await banco.query('UPDATE frete_ctes SET ? WHERE id = ?', [campos, existe.id])
    return { tipo: 'cte', id: existe.id, novo: false, texto: `CT-e ${c.numero} (${c.emitente.nome}) já estava no sistema` }
  }
  const [r] = await banco.query('INSERT INTO frete_ctes SET ?', [
    { ...campos, chave: c.chave, origem, anexo_id: anexoId || null, cancelado: canceladoAntes ? 1 : 0 }
  ])
  return {
    tipo: 'cte',
    id: r.insertId,
    novo: true,
    texto: `CT-e ${c.numero} · ${c.emitente.nome} · R$ ${arred(c.valor_total).toFixed(2).replace('.', ',')}`
  }
}

async function gravarNfe(xml, origem) {
  const n = lerNfe(xml)
  await banco.query(
    `INSERT INTO frete_nfes (chave, numero, emissao, emitente_cnpj, destinatario_nome, valor, peso_bruto, peso_liquido, transportadora_cnpj, origem)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE numero = VALUES(numero), valor = VALUES(valor), peso_bruto = VALUES(peso_bruto), peso_liquido = VALUES(peso_liquido)`,
    [n.chave, n.numero, n.emissao, n.emitente_cnpj, n.destinatario_nome, n.valor, n.peso_bruto, n.peso_liquido, n.transportadora_cnpj, origem]
  )
  return { tipo: 'nfe', novo: true, texto: `NF-e ${n.numero} · ${n.peso_bruto || 0} kg` }
}

async function aplicarEvento(xml) {
  const e = lerEventoCte(xml)
  if (!e.cancelamento) return { tipo: 'evento', texto: `Evento de CT-e (${e.descricao || e.tipo_evento}) ignorado` }
  const [r] = await banco.query('UPDATE frete_ctes SET cancelado = 1 WHERE chave = ?', [e.chave])
  if (!r.affectedRows) await gravarConfig(`cancelado:${e.chave}`, e.data || '1')
  return { tipo: 'evento', texto: `Cancelamento do CT-e ${e.chave.slice(25, 34).replace(/^0+/, '')} registrado` }
}

function limparOutras(lista) {
  return (Array.isArray(lista) ? lista : [])
    .map((o) => {
      const item = { descricao: String(o.descricao || 'Cobrança').slice(0, 200), valor: numeroOuNulo(o.valor) || 0 }
      const moeda = String(o.moeda || '').toUpperCase().slice(0, 3)
      if (moeda && moeda !== 'BRL') {
        item.moeda = moeda
        if (numeroOuNulo(o.valor_moeda) != null) item.valor_moeda = numeroOuNulo(o.valor_moeda)
        if (numeroOuNulo(o.fator) != null) item.fator = numeroOuNulo(o.fator)
      }
      return item
    })
    .filter((o) => o.valor)
}

async function cambioDasCobrancas(outras, emissao) {
  const fatores = {}
  for (const o of outras) {
    if (o.moeda && o.moeda !== 'BRL' && Number(o.fator) > 1) {
      const k = `${o.moeda}|${o.fator}`
      fatores[k] = (fatores[k] || 0) + 1
    }
  }
  const maisComum = Object.entries(fatores).sort((a, b) => b[1] - a[1])[0]
  if (!maisComum) return { cambio_fatura: null, cambio_ptax: null, cambio_data: null }
  const [moeda, fator] = maisComum[0].split('|')
  const ptax = await cambioReferencia(emissao, moeda)
  return {
    cambio_fatura: Number(fator),
    cambio_ptax: ptax ? ptax.taxa : null,
    cambio_data: ptax ? ptax.data : null
  }
}

async function atualizarCambios() {
  const [faturas] = await banco.query(
    `SELECT id, emissao, outras_cobrancas, cambio_fatura, cambio_ptax, cambio_data FROM frete_faturas
     WHERE cambio_fatura IS NOT NULL AND (emissao IS NULL OR emissao >= DATE_SUB(CURDATE(), INTERVAL 120 DAY))`
  )
  for (const f of faturas) {
    let outras = f.outras_cobrancas
    if (typeof outras === 'string') {
      try {
        outras = JSON.parse(outras)
      } catch (_) {
        outras = []
      }
    }
    const emissao = f.emissao instanceof Date ? f.emissao.toISOString().slice(0, 10) : dataOuNulo(f.emissao)
    const c = await cambioDasCobrancas(Array.isArray(outras) ? outras : [], emissao)
    if (c.cambio_ptax == null) continue
    const dataAtual = f.cambio_data instanceof Date ? f.cambio_data.toISOString().slice(0, 10) : dataOuNulo(f.cambio_data)
    if (Math.abs(Number(f.cambio_ptax || 0) - c.cambio_ptax) > 0.00001 || dataAtual !== c.cambio_data) {
      await banco.query('UPDATE frete_faturas SET cambio_ptax = ?, cambio_data = ? WHERE id = ?', [c.cambio_ptax, c.cambio_data, f.id])
    }
  }
}

async function gravarFatura(doc, origem, anexoId) {
  const numero = String(doc.numero || '').trim().slice(0, 60)
  if (!numero) throw new Error('Fatura sem número.')
  const transportadoraId =
    doc.transportadora_id || (await garantirTransportadora({ cnpj: doc.emitente_cnpj, nome: doc.emitente_nome }))
  const outras = limparOutras(doc.outras_cobrancas)
  const cambio = await cambioDasCobrancas(outras, dataOuNulo(doc.data_emissao || doc.emissao))
  const campos = {
    transportadora_id: transportadoraId,
    numero,
    emissao: dataOuNulo(doc.data_emissao || doc.emissao),
    vencimento: dataOuNulo(doc.data_vencimento || doc.vencimento),
    valor: numeroOuNulo(doc.valor_total ?? doc.valor) || 0,
    moeda: String(doc.moeda || 'BRL').toUpperCase().slice(0, 3),
    emitente_nome: doc.emitente_nome ? String(doc.emitente_nome).slice(0, 200) : null,
    emitente_cnpj: somenteDigitos(doc.emitente_cnpj) || null,
    outras_cobrancas: JSON.stringify(outras),
    referencia: doc.referencia ? String(doc.referencia).slice(0, 160) : null,
    ...cambio
  }
  const [[existe]] = await banco.query(
    'SELECT id FROM frete_faturas WHERE numero = ? AND (transportadora_id <=> ?)',
    [numero, transportadoraId]
  )
  let id
  if (existe) {
    id = existe.id
    await banco.query('UPDATE frete_faturas SET ? WHERE id = ?', [campos, id])
  } else {
    const [r] = await banco.query('INSERT INTO frete_faturas SET ?', [{ ...campos, origem, anexo_id: anexoId || null }])
    id = r.insertId
  }
  const itens = (doc.ctes || [])
    .map((c) => ({
      numero_cte: numeroCte(c.numero),
      chave_cte: somenteDigitos(c.chave).length === 44 ? somenteDigitos(c.chave) : null,
      valor_informado: numeroOuNulo(c.valor)
    }))
    .filter((c) => c.numero_cte || c.chave_cte)
  if (itens.length || !existe) {
    await banco.query('DELETE FROM frete_fatura_itens WHERE fatura_id = ?', [id])
    for (const it of itens) {
      await banco.query('INSERT INTO frete_fatura_itens SET ?', [{ ...it, fatura_id: id }])
    }
  }
  return {
    tipo: 'fatura',
    id,
    novo: !existe,
    texto: `Fatura ${numero} · ${campos.emitente_nome || ''} · ${campos.moeda} ${campos.valor.toFixed(2).replace('.', ',')} · ${itens.length || !outras.length ? `${itens.length} CT-e(s)` : `${outras.length} taxa(s)`}`
  }
}

async function gravarBoleto(doc, origem, anexoId, faturaId) {
  const b = lerBoleto(doc.linha_digitavel || doc.linha, doc.data_vencimento || doc.vencimento)
  if (!b.linha || b.linha.length < 44) throw new Error(b.erro || 'Linha digitável não encontrada no boleto.')
  if (b.tipo === 'arrecadacao') throw new Error(b.erro)
  const beneficiarioCnpj = somenteDigitos(doc.beneficiario_cnpj) || null
  const transportadoraId =
    doc.transportadora_id ||
    (beneficiarioCnpj || doc.beneficiario_nome
      ? await garantirTransportadoraExistente({ cnpj: beneficiarioCnpj, nome: doc.beneficiario_nome })
      : null)
  const campos = {
    valido: b.valido ? 1 : 0,
    banco: b.banco || null,
    valor: b.valor || 0,
    vencimento: b.vencimento,
    valor_impresso: numeroOuNulo(doc.valor),
    vencimento_impresso: dataOuNulo(doc.data_vencimento || doc.vencimento),
    beneficiario_nome: doc.beneficiario_nome ? String(doc.beneficiario_nome).slice(0, 200) : null,
    beneficiario_cnpj: beneficiarioCnpj,
    pagador_cnpj: somenteDigitos(doc.pagador_cnpj) || null,
    numero_documento: doc.numero_documento ? String(doc.numero_documento).slice(0, 60) : null,
    transportadora_id: transportadoraId
  }
  if (faturaId) {
    campos.fatura_id = faturaId
    campos.vinculo_manual = doc.vinculo_manual ? 1 : 0
  }
  const [[existe]] = await banco.query('SELECT id FROM frete_boletos WHERE linha = ?', [b.linha])
  if (existe) {
    await banco.query('UPDATE frete_boletos SET ? WHERE id = ?', [campos, existe.id])
    return { tipo: 'boleto', id: existe.id, novo: false, texto: 'Boleto já estava no sistema' }
  }
  const [r] = await banco.query('INSERT INTO frete_boletos SET ?', [{ ...campos, linha: b.linha, origem, anexo_id: anexoId || null }])
  return {
    tipo: 'boleto',
    id: r.insertId,
    novo: true,
    texto: `Boleto R$ ${b.valor.toFixed(2).replace('.', ',')} · vence ${b.vencimento ? b.vencimento.split('-').reverse().join('/') : '—'}${b.valido ? '' : ' · LINHA INVÁLIDA'}`
  }
}

async function garantirTransportadoraExistente({ cnpj, nome }) {
  const raiz = String(cnpj || '').length === 14 ? raizCnpj(cnpj) : null
  if (raiz) {
    const [[t]] = await banco.query('SELECT id FROM frete_transportadoras WHERE cnpj_raiz = ?', [raiz])
    if (t) return t.id
  }
  const n = norm(nome)
  if (n.length >= 6) {
    const [todas] = await banco.query('SELECT id, nome FROM frete_transportadoras')
    const t = todas.find((x) => {
      const tn = norm(x.nome)
      return tn.length >= 6 && (tn === n || tn.includes(n) || n.includes(tn))
    })
    if (t) return t.id
  }
  return null
}

function textoDoXml(buffer) {
  const inicio = buffer.slice(0, 200).toString('latin1')
  const latin = /encoding=["']ISO-8859-1["']/i.test(inicio) || /encoding=["']windows-1252["']/i.test(inicio)
  return buffer.toString(latin ? 'latin1' : 'utf8').replace(/^﻿/, '')
}

function tipoDoConteudo(buffer, nome) {
  const ini = buffer.slice(0, 5).toString('latin1')
  if (ini.startsWith('%PDF')) return 'pdf'
  if (ini.startsWith('PK')) return 'zip'
  const txt = buffer.slice(0, 300).toString('latin1').replace(/^﻿|^ï»¿/, '').trimStart()
  if (txt.startsWith('<')) return 'xml'
  if (/\.xml$/i.test(nome || '')) return 'xml'
  return 'outro'
}

async function processarConteudo(buffer, nome, origem, anexoId) {
  const tipo = tipoDoConteudo(buffer, nome)
  if (tipo === 'zip') {
    const resultados = []
    for (const arq of lerZip(buffer)) {
      try {
        resultados.push(...(await processarConteudo(arq.conteudo, arq.nome, origem, anexoId)))
      } catch (e) {
        resultados.push({ tipo: 'erro', texto: `${arq.nome}: ${e.message}` })
      }
    }
    return resultados
  }
  if (tipo === 'xml') {
    const xml = textoDoXml(buffer)
    const qual = identificarXml(xml)
    if (qual === 'cte') return [await gravarCte(xml, origem, anexoId)]
    if (qual === 'nfe') return [await gravarNfe(xml, origem)]
    if (qual === 'evento_cte') return [await aplicarEvento(xml)]
    if (qual === 'resumo_cte' || qual === 'evento_nfe') return []
    if (qual === 'cte_os') return [{ tipo: 'ignorado', texto: `${nome}: CT-e OS (serviço) não é auditado` }]
    return [{ tipo: 'ignorado', texto: `${nome}: XML não reconhecido (esperado CT-e, NF-e ou evento)` }]
  }
  if (tipo === 'pdf') {
    const docs = await lerPdf(buffer.toString('base64'), nome, buffer)
    const resultados = []
    let faturaDoArquivo = null
    const ordenados = [...docs].sort((a, b) => (a.tipo === 'fatura' ? -1 : b.tipo === 'fatura' ? 1 : 0))
    for (const d of ordenados) {
      try {
        if (d.tipo === 'fatura') {
          const r = await gravarFatura(d, origem, anexoId)
          faturaDoArquivo = r.id
          if (Array.isArray(d.avisos) && d.avisos.length) r.texto += ` (confira: ${d.avisos.join('; ')})`
          resultados.push(r)
        } else if (d.tipo === 'boleto') {
          resultados.push(await gravarBoleto(d, origem, anexoId, faturaDoArquivo))
        } else if (d.tipo === 'dacte') {
          const chave = somenteDigitos(d.chave)
          const [[c]] = chave.length === 44 ? await banco.query('SELECT id FROM frete_ctes WHERE chave = ?', [chave]) : [[null]]
          resultados.push({
            tipo: 'dacte',
            texto: c
              ? `DACTE ${d.numero || ''}: o XML deste CT-e já está no sistema`
              : `DACTE ${d.numero || ''} em PDF: envie o XML do CT-e para auditar`
          })
        } else {
          resultados.push({ tipo: 'ignorado', texto: `${nome}: ${d.descricao || 'documento não reconhecido'}` })
        }
      } catch (e) {
        resultados.push({ tipo: 'erro', texto: `${nome} (${d.tipo}): ${e.message}` })
      }
    }
    if (!resultados.length) resultados.push({ tipo: 'ignorado', texto: `${nome}: nenhum documento de frete encontrado` })
    return resultados
  }
  return [{ tipo: 'ignorado', texto: `${nome}: tipo de arquivo não suportado (use XML, PDF ou ZIP)` }]
}

async function processarArquivo({ nome, buffer, origem = 'upload', remetente, assunto }) {
  if (!buffer || !buffer.length) throw new Error('Arquivo vazio.')
  if (buffer.length > TAMANHO_MAXIMO) throw new Error('Arquivo maior que 15 MB.')
  const hash = crypto.createHash('sha256').update(buffer).digest('hex')
  const [[ja]] = await banco.query('SELECT id, resultado FROM frete_anexos WHERE hash = ?', [hash])
  if (ja) {
    let anteriores = []
    try {
      anteriores = JSON.parse(ja.resultado || '[]')
    } catch (_) {}
    return { anexo_id: ja.id, duplicado: true, resultados: anteriores.map((r) => ({ ...r, novo: false })) }
  }
  const tipo = tipoDoConteudo(buffer, nome)
  const mime = { pdf: 'application/pdf', xml: 'application/xml', zip: 'application/zip' }[tipo] || 'application/octet-stream'
  const [r] = await banco.query('INSERT INTO frete_anexos SET ?', [
    {
      hash,
      nome: String(nome || 'arquivo').slice(0, 255),
      tipo_mime: mime,
      tamanho: buffer.length,
      origem,
      remetente: remetente ? String(remetente).slice(0, 255) : null,
      assunto: assunto ? String(assunto).slice(0, 255) : null,
      conteudo: buffer
    }
  ])
  const anexoId = r.insertId
  let resultados
  try {
    resultados = await processarConteudo(buffer, nome, origem, anexoId)
  } catch (e) {
    resultados = [{ tipo: 'erro', texto: `${nome}: ${e.message}` }]
  }
  const houveErroDeLeitura = !resultados.some((x) => x.id || ['nfe', 'evento', 'dacte'].includes(x.tipo))
  if (houveErroDeLeitura) {
    await banco.query('DELETE FROM frete_anexos WHERE id = ?', [anexoId])
  } else {
    await banco.query('UPDATE frete_anexos SET resultado = ? WHERE id = ?', [JSON.stringify(resultados), anexoId])
  }
  return { anexo_id: houveErroDeLeitura ? null : anexoId, duplicado: false, resultados }
}

module.exports = {
  processarArquivo,
  atualizarCambios,
  limparOutras,
  gravarFatura,
  gravarBoleto,
  gravarCte,
  garantirTransportadora,
  numeroOuNulo,
  dataOuNulo
}
