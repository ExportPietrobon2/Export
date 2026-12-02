const { blocos, bloco, texto, numero, atributo } = require('./xml')

const so = (v) => String(v || '').replace(/\D/g, '')

function identificarXml(xml) {
  const ini = String(xml).slice(0, 4000)
  if (/<(?:\w+:)?(procEventoCTe|eventoCTe)[\s>]/.test(ini)) return 'evento_cte'
  if (/<(?:\w+:)?(cteProc|CTe)[\s>]/.test(ini) && /<(?:\w+:)?infCte[\s>]/.test(xml)) return 'cte'
  if (/<(?:\w+:)?(cteOSProc|CTeOS)[\s>]/.test(ini)) return 'cte_os'
  if (/<(?:\w+:)?(procEventoNFe|resEvento)[\s>]/.test(ini)) return 'evento_nfe'
  if (/<(?:\w+:)?(nfeProc|NFe)[\s>]/.test(ini) && /<(?:\w+:)?infNFe[\s>]/.test(xml)) return 'nfe'
  if (/<(?:\w+:)?resCTe[\s>]/.test(ini)) return 'resumo_cte'
  return 'desconhecido'
}

function pessoa(xml) {
  if (!xml) return { cnpj: null, nome: null, uf: null, municipio: null }
  const end = bloco(xml, 'ender\\w*')
  return {
    cnpj: so(texto(xml, 'CNPJ') || texto(xml, 'CPF')) || null,
    nome: texto(xml, 'xNome'),
    uf: texto(end, 'UF'),
    municipio: texto(end, 'xMun')
  }
}

function pesosDaCarga(infCarga) {
  const medidas = blocos(infCarga, 'infQ').map((q) => {
    const unidade = texto(q, 'cUnid')
    let qtd = numero(q, 'qCarga') || 0
    if (unidade === '02') qtd *= 1000
    return { unidade, tipo: String(texto(q, 'tpMed') || '').toUpperCase(), qtd }
  })
  const kg = medidas.filter((m) => m.unidade === '01' || m.unidade === '02')
  const achar = (re) => kg.find((m) => re.test(m.tipo))
  const real = achar(/REAL|BRUTO|AFERIDO/) || achar(/^(?!.*CUB)/) || kg[0]
  const cubado = achar(/CUB/)
  const taxado = achar(/BASE|CALC|TAXAD|COBRAD/)
  const maior = kg.reduce((m, x) => Math.max(m, x.qtd), 0)
  return {
    peso_real: real ? real.qtd : null,
    peso_cubado: cubado ? cubado.qtd : null,
    peso_taxado: taxado ? taxado.qtd : maior || null,
    medidas
  }
}

function lerCte(xml) {
  const inf = bloco(xml, 'infCte')
  const chave = so(atributo(xml, 'infCte', 'Id'))
  if (!inf || chave.length !== 44) throw new Error('XML de CT-e sem chave de acesso válida.')
  const ide = bloco(inf, 'ide')
  const emit = bloco(inf, 'emit')
  const rem = pessoa(bloco(inf, 'rem'))
  const dest = pessoa(bloco(inf, 'dest'))
  const exped = pessoa(bloco(inf, 'exped'))
  const receb = pessoa(bloco(inf, 'receb'))

  let tomador = null
  const toma4 = bloco(ide, 'toma4')
  if (toma4) tomador = pessoa(toma4)
  else {
    const cod = texto(bloco(ide, 'toma3') || bloco(ide, 'toma03'), 'toma')
    tomador = { 0: rem, 1: exped, 2: receb, 3: dest }[cod] || null
  }

  const vPrest = bloco(inf, 'vPrest')
  const componentes = blocos(vPrest, 'Comp').map((c) => ({ nome: texto(c, 'xNome') || '', valor: numero(c, 'vComp') || 0 }))
  const imp = bloco(inf, 'imp')
  const infCarga = bloco(inf, 'infCarga')
  const pesos = pesosDaCarga(infCarga)
  const infDoc = bloco(inf, 'infDoc')
  const nfes = blocos(infDoc, 'infNFe')
    .map((b) => so(texto(b, 'chave')))
    .filter((c) => c.length === 44)
  const notasPapel = blocos(infDoc, 'infNF').map((b) => texto(b, 'nDoc')).filter(Boolean)
  const complementado = so(texto(bloco(inf, 'infCteComp'), 'chCTe') || texto(bloco(inf, 'infCteComp'), 'chave'))
  const substituido = so(texto(bloco(inf, 'infCteSub'), 'chCte') || texto(bloco(inf, 'infCteSub'), 'chCTe'))
  const prot = bloco(xml, 'infProt')

  return {
    chave,
    numero: texto(ide, 'nCT'),
    serie: texto(ide, 'serie'),
    modal: texto(ide, 'modal'),
    tipo: Number(texto(ide, 'tpCTe') || 0),
    tipo_servico: Number(texto(ide, 'tpServ') || 0),
    emissao: (texto(ide, 'dhEmi') || '').slice(0, 10) || null,
    cfop: texto(ide, 'CFOP'),
    uf_inicio: texto(ide, 'UFIni'),
    municipio_inicio: texto(ide, 'xMunIni'),
    uf_fim: texto(ide, 'UFFim'),
    municipio_fim: texto(ide, 'xMunFim'),
    emitente: { cnpj: so(texto(emit, 'CNPJ')) || null, nome: texto(emit, 'xNome'), fantasia: texto(emit, 'xFant') },
    remetente: rem,
    destinatario: dest,
    tomador,
    valor_total: numero(vPrest, 'vTPrest') || 0,
    valor_receber: numero(vPrest, 'vRec') || 0,
    componentes,
    icms_aliquota: numero(imp, 'pICMS') || 0,
    icms_valor: numero(imp, 'vICMS') || 0,
    icms_base: numero(imp, 'vBC') || 0,
    valor_carga: numero(infCarga, 'vCarga') || 0,
    produto: texto(infCarga, 'proPred'),
    ...pesos,
    nfes,
    notas_papel: notasPapel,
    chave_referenciada: complementado || substituido || null,
    protocolo: texto(prot, 'nProt'),
    status_sefaz: texto(prot, 'cStat')
  }
}

function lerNfe(xml) {
  const inf = bloco(xml, 'infNFe')
  const chave = so(atributo(xml, 'infNFe', 'Id'))
  if (!inf || chave.length !== 44) throw new Error('XML de NF-e sem chave de acesso válida.')
  const ide = bloco(inf, 'ide')
  const emit = bloco(inf, 'emit')
  const dest = bloco(inf, 'dest')
  const transp = bloco(inf, 'transp')
  const vols = blocos(transp, 'vol')
  const pesoB = vols.reduce((s, v) => s + (numero(v, 'pesoB') || 0), 0)
  const pesoL = vols.reduce((s, v) => s + (numero(v, 'pesoL') || 0), 0)
  return {
    chave,
    numero: texto(ide, 'nNF'),
    serie: texto(ide, 'serie'),
    emissao: (texto(ide, 'dhEmi') || texto(ide, 'dEmi') || '').slice(0, 10) || null,
    emitente_cnpj: so(texto(emit, 'CNPJ')) || null,
    emitente_nome: texto(emit, 'xNome'),
    destinatario_nome: texto(dest, 'xNome'),
    destinatario_cnpj: so(texto(dest, 'CNPJ') || texto(dest, 'CPF')) || null,
    destino_uf: texto(bloco(dest, 'enderDest'), 'UF'),
    valor: numero(bloco(inf, 'ICMSTot'), 'vNF') || 0,
    peso_bruto: pesoB || null,
    peso_liquido: pesoL || null,
    transportadora_cnpj: so(texto(bloco(transp, 'transporta'), 'CNPJ')) || null,
    modalidade_frete: texto(transp, 'modFrete')
  }
}

function lerEventoCte(xml) {
  const inf = bloco(xml, 'infEvento')
  const tipo = texto(inf, 'tpEvento')
  const ret = bloco(xml, 'retEventoCTe')
  const status = texto(ret, 'cStat')
  return {
    chave: so(texto(inf, 'chCTe')),
    tipo_evento: tipo,
    descricao: texto(inf, 'descEvento'),
    cancelamento: tipo === '110111' && (!status || status === '135' || status === '136'),
    data: (texto(inf, 'dhEvento') || '').slice(0, 10) || null
  }
}

module.exports = { identificarXml, lerCte, lerNfe, lerEventoCte, somenteDigitos: so }
