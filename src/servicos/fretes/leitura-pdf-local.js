const { textoDoPdf } = require('./pdf-texto')
const { lerBoleto } = require('./boleto')
const { raizCnpj, norm, cnpjPietrobon } = require('./regras')

const RE_DINHEIRO = /(?<![\d.,])(\d{1,3}(?:\.\d{3})*,\d{2})(?![\d,])/g
const RE_DATA = /\b(\d{2})\/(\d{2})\/(\d{4})\b/g
const RE_CNPJ = /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g
const RE_LINHA_BOLETO = /(\d{5})\.?(\d{5})\s*(\d{5})\.?(\d{6})\s*(\d{5})\.?(\d{6})\s*(\d)\s*(\d{14})/g

const dinheiro = (s) => Number(String(s).replace(/\./g, '').replace(',', '.'))
const dinheirosDa = (linha) => [...String(linha || '').matchAll(RE_DINHEIRO)].map((m) => dinheiro(m[1]))
const datasDa = (linha) =>
  [...String(linha || '').matchAll(RE_DATA)]
    .filter((m) => Number(m[1]) <= 31 && Number(m[2]) <= 12)
    .map((m) => `${m[3]}-${m[2]}-${m[1]}`)
const cnpjsDa = (linha) => [...String(linha || '').matchAll(RE_CNPJ)].map((m) => m[0].replace(/\D/g, ''))

function dvChave(chave43) {
  let soma = 0
  let peso = 2
  for (let i = chave43.length - 1; i >= 0; i--) {
    soma += Number(chave43[i]) * peso
    peso = peso === 9 ? 2 : peso + 1
  }
  const resto = soma % 11
  return resto < 2 ? 0 : 11 - resto
}

const UFS_IBGE = new Set([11, 12, 13, 14, 15, 16, 17, 21, 22, 23, 24, 25, 26, 27, 28, 29, 31, 32, 33, 35, 41, 42, 43, 50, 51, 52, 53])

function cnpjValido(c) {
  if (!/^\d{14}$/.test(c) || /^(\d)\1{13}$/.test(c)) return false
  const calc = (base) => {
    let soma = 0
    let peso = base.length - 7
    for (const d of base) {
      soma += Number(d) * peso--
      if (peso < 2) peso = 9
    }
    const r = soma % 11
    return r < 2 ? 0 : 11 - r
  }
  return calc(c.slice(0, 12)) === Number(c[12]) && calc(c.slice(0, 13)) === Number(c[13])
}

function chaveCteValida(c) {
  if (!/^\d{44}$/.test(c)) return false
  if (!UFS_IBGE.has(Number(c.slice(0, 2)))) return false
  const mes = Number(c.slice(4, 6))
  if (mes < 1 || mes > 12) return false
  if (c.slice(20, 22) !== '57') return false
  if (!cnpjValido(c.slice(6, 20))) return false
  return dvChave(c.slice(0, 43)) === Number(c[43])
}

function chavesCte(linha) {
  const achadas = []
  const texto = String(linha || '')
  for (const m of texto.matchAll(/\d(?:[.\-/ ]?\d){43,}/g)) {
    const digitos = m[0].replace(/\D/g, '')
    if (digitos.length > 140) continue
    for (let i = 0; i + 44 <= digitos.length; i++) {
      const c = digitos.slice(i, i + 44)
      if (chaveCteValida(c)) {
        achadas.push(c)
        break
      }
    }
  }
  return achadas
}

const MOEDAS = 'BRL|USD|EUR|GBP|CNY|R\\$|US\\$'

function linhaDeTaxa(linha) {
  const l = String(linha || '').trim()
  if (/^(SUB)?TOTAL\b/i.test(l)) return null
  const fim = new RegExp(`R\\$\\s*(\\d{1,3}(?:\\.\\d{3})*,\\d{2})$`).exec(l)
  if (!fim) return null
  const primeiraMoeda = new RegExp(`\\s(${MOEDAS})\\s*\\d`).exec(l)
  if (!primeiraMoeda) return null
  const descricao = l.slice(0, primeiraMoeda.index).replace(/[\s:;-]+$/, '').trim()
  if (descricao.length < 2 || /^\d/.test(descricao)) return null
  const meio = l.slice(primeiraMoeda.index, fim.index)
  const moeda = primeiraMoeda[1].replace('R$', 'BRL').replace('US$', 'USD')
  const valores = [...meio.matchAll(/(\d{1,3}(?:\.\d{3})*,\d{2})(?![\d])/g)].map((m) => dinheiro(m[1]))
  const fatorM = /\s(\d{1,2},\d{3,6})\s/.exec(meio + ' ')
  return {
    descricao: descricao.slice(0, 200),
    valor: dinheiro(fim[1]),
    moeda,
    valor_moeda: valores.length ? valores[valores.length - 1] : null,
    fator: fatorM ? dinheiro(fatorM[1]) : moeda === 'BRL' ? 1 : null
  }
}

function depoisDoRotulo(linhas, rotulo, extrair, alcance = 2) {
  for (let i = 0; i < linhas.length; i++) {
    const m = rotulo.exec(linhas[i])
    if (!m) continue
    const resto = linhas[i].slice(m.index + m[0].length)
    const noMesmo = extrair(resto)
    if (noMesmo && noMesmo.length) return noMesmo
    for (let k = 1; k <= alcance && i + k < linhas.length; k++) {
      const v = extrair(linhas[i + k])
      if (v && v.length) return v
    }
  }
  return null
}

function nomeDaEmpresa(linhas, cnpj) {
  for (const l of linhas) {
    const m = /Raz[aã]o\s+Social\s*:?\s*(.+)$/i.exec(l)
    if (m && !/PIETROBON/i.test(m[1]) && m[1].trim().length > 3) return m[1].replace(/\s*CNPJ.*$/i, '').replace(/[.\s]+$/, '').trim()
  }
  for (const l of linhas) {
    const m = /Benefici[aá]rio\s*:?\s*(.+?)\s*(?:CPF|CNPJ|\d{2}\.\d{3}\.\d{3}\/)/i.exec(l)
    if (m && m[1] && !/PIETROBON/i.test(m[1]) && m[1].length > 3) return m[1].replace(/[-–/:]+$/, '').trim()
  }
  if (cnpj) {
    for (const l of linhas) {
      if (!cnpjsDa(l).includes(cnpj)) continue
      const antes = l
        .split(RE_CNPJ)[0]
        .replace(/(Benefici[aá]rio|Raz[aã]o Social|Emitente|Cedente|CPF\/CNPJ|CNPJ\/CPF|CNPJ|CPF|:|\/)/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      if (antes.length > 3 && /[A-Z]{3}/.test(antes) && !/PIETROBON/i.test(antes)) return antes
    }
  }
  const empresa = linhas.find(
    (l) => /\b(LTDA|S\.?\/?A\.?|EIRELI|ME|TRANSPORT\w*|LOG[IÍ]STIC\w*)\b/i.test(l) && !/PIETROBON/i.test(l) && l.length < 80
  )
  return empresa ? empresa.trim() : null
}

function extrairDocumentos(texto, nomeArquivo) {
  const linhas = String(texto || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  const tudo = linhas.join('\n')
  const raizNossa = raizCnpj(cnpjPietrobon())
  const ehNosso = (c) => raizCnpj(c) === raizNossa
  const documentos = []

  const boletos = []
  const vistos = new Set()
  for (const m of tudo.replace(/\n/g, ' ').matchAll(RE_LINHA_BOLETO)) {
    const linha = m.slice(1).join('')
    if (vistos.has(linha)) continue
    vistos.add(linha)
    const b = lerBoleto(linha)
    if (b.tipo !== 'bancario') continue
    boletos.push(b)
  }

  const cnpjs = cnpjsDa(tudo)
  const contagem = {}
  cnpjs.filter((c) => !ehNosso(c)).forEach((c) => (contagem[c] = (contagem[c] || 0) + 1))
  const cnpjBeneficiario =
    (depoisDoRotulo(linhas, /Benefici[aá]rio/i, (l) => cnpjsDa(l).filter((c) => !ehNosso(c)), 1) || [])[0] ||
    Object.entries(contagem).sort((a, b) => b[1] - a[1])[0]?.[0] ||
    null
  const nomeEmitente = nomeDaEmpresa(linhas, cnpjBeneficiario)

  const ehDacte = /DACTE|Documento Auxiliar do Conhecimento de Transporte/i.test(tudo)
  if (ehDacte && !boletos.length) {
    const chaves = [...new Set(linhas.flatMap(chavesCte))]
    if (chaves.length) {
      const valores = depoisDoRotulo(linhas, /Valor Total do Servi[cç]o|Valor a Receber/i, dinheirosDa, 3)
      for (const chave of chaves.slice(0, 1)) {
        documentos.push({
          tipo: 'dacte',
          chave,
          numero: String(Number(chave.slice(25, 34))),
          valor: valores ? valores[0] : null
        })
      }
      return documentos
    }
  }

  const numeroDocBoleto = depoisDoRotulo(
    linhas,
    /N[º°o]\.?\s*do\s*Documento/i,
    (l) => {
      const sem = l.replace(RE_DATA, ' ').replace(RE_DINHEIRO, ' ')
      const m = /\b([A-Z]{0,4}\d[\w./-]{1,20})\b/.exec(sem)
      return m ? [m[1]] : null
    },
    1
  )
  const valorImpresso = depoisDoRotulo(linhas, /\(=\)\s*Valor\s*do\s*Documento/i, (l) => {
    const d = dinheirosDa(l)
    return d.length ? [d[d.length - 1]] : null
  }, 1)
  const vencimentoImpresso = (depoisDoRotulo(linhas, /Vencimento/i, datasDa, 1) || []).slice(-1)

  boletos.forEach((b, i) => {
    documentos.push({
      tipo: 'boleto',
      linha_digitavel: b.linha,
      valor: boletos.length === 1 && valorImpresso ? valorImpresso[0] : null,
      data_vencimento: boletos.length === 1 && vencimentoImpresso.length ? vencimentoImpresso[0] : null,
      beneficiario_nome: nomeEmitente,
      beneficiario_cnpj: cnpjBeneficiario,
      pagador_cnpj: cnpjs.find(ehNosso) || null,
      numero_documento: i === 0 && numeroDocBoleto ? numeroDocBoleto[0] : null
    })
  })

  const ctes = []
  const porNumero = new Set()
  for (const l of linhas) {
    if (/DACTE|NRO\.?\s*DOCUMENTO/i.test(l)) continue
    for (const chave of chavesCte(l)) {
      const numero = String(Number(chave.slice(25, 34)))
      if (porNumero.has(numero)) continue
      porNumero.add(numero)
      const v = dinheirosDa(l)
      ctes.push({ numero, chave, valor: v.length ? v[v.length - 1] : null })
    }
    for (const m of l.matchAll(/\b(?:CT-?e|CTE|CTRC|Conhecimento)\s*(?:n[º°o.]*\s*)?:?\s*(\d{1,9})(?:\/\d{1,4}){0,2}\b/gi)) {
      const numero = String(Number(m[1]))
      if (porNumero.has(numero) || numero === '0') continue
      porNumero.add(numero)
      const v = dinheirosDa(l.slice(m.index))
      ctes.push({ numero, chave: null, valor: v.length ? v[v.length - 1] : null })
    }
  }

  const documentoDeVenda =
    /COMMERCIAL\s+INVOICE|PROFORMA|PRO-FORMA|PACKING\s+LIST|INCOTERM|IMPORTER|CONSIGNEE|EXPORTER|PEDIDO\s+DE\s+(VENDA|EXPORTA)|NOTA\s+FISCAL\s+DE\s+VENDA/i.test(tudo)
  const emitenteEhPietrobon = !cnpjBeneficiario || ehNosso(cnpjBeneficiario)
  const temChaveCte = ctes.some((c) => c.chave)
  const pareceFatura =
    (ctes.length > 0 || boletos.length > 0) &&
    !emitenteEhPietrobon &&
    (!documentoDeVenda || temChaveCte) &&
    (/FATURA|DUPLICATA|INVOICE|DEMONSTRATIVO/i.test(tudo) || ctes.length > 0)
  if (pareceFatura) {
    const avisos = []
    let numero = null
    const padroes = [
      /(?:FATURA|DUPLICATA|INVOICE)\s*(?:N[º°o]\.?|N[ÚU]MERO|NR\.?|#)?\s*:?\s*([A-Z]{0,4}\d[\w./-]{0,20})/i,
      /(?:FATURA|DUPLICATA|INVOICE)[^\n]{0,60}?(?:\bN[º°o]\.?|\bN[ÚU]MERO|\bNR\.?|#)\s*:?\s*([A-Z]{0,4}\d[\w./-]{0,20})/i
    ]
    for (const re of padroes) {
      for (const l of linhas) {
        const m = re.exec(l)
        if (m) {
          numero = m[1].replace(/\/\d{1,3}\/\d{1,3}$/, '').replace(/[.,;:]+$/, '')
          break
        }
      }
      if (numero) break
    }
    if (!numero && numeroDocBoleto) numero = numeroDocBoleto[0]
    if (!numero) {
      const m = /(?:FAT(?:URA)?|DUP|NF)[\s_-]*0*(\d{3,})/i.exec(nomeArquivo || '')
      if (m) {
        numero = m[1]
        avisos.push('número tirado do nome do arquivo')
      }
    }
    if (!numero) {
      const linhaFatura = linhas.findIndex((l) => /FATURA/i.test(l))
      const prox = linhaFatura >= 0 ? linhas.slice(linhaFatura, linhaFatura + 3).join(' ') : ''
      const m = /\b(\d{3,10})\/\d{1,3}\/\d{1,3}\b/.exec(prox)
      if (m) numero = m[1]
    }

    let valor = null
    const totalRotulado = depoisDoRotulo(
      linhas,
      /VALOR\s*TOTAL|TOTAL\s*(DA\s*FATURA|DA\s*DUPLICATA|GERAL|A\s*PAGAR)|VALOR\s*(A\s*PAGAR|L[IÍ]QUIDO)/i,
      (l) => {
        const d = dinheirosDa(l)
        return d.length ? [Math.max(...d)] : null
      },
      1
    )
    if (totalRotulado) valor = totalRotulado[0]
    if (valor == null && boletos.length === 1) valor = boletos[0].valor
    if (valor == null && ctes.length) {
      valor = ctes.reduce((s, c) => s + (Number(c.valor) || 0), 0)
      avisos.push('valor total calculado pela soma dos CT-es')
    }

    const vencimento =
      (depoisDoRotulo(linhas, /VENCIMENTO|VENC\.?/i, datasDa, 1) || []).slice(-1)[0] ||
      (boletos.length === 1 && boletos[0].vencimento) ||
      null
    const emissao = (depoisDoRotulo(linhas, /EMISS[AÃ]O/i, datasDa, 1) || [])[0] || datasDa(tudo)[0] || null

    if (!ctes.length) avisos.push('CT-es da fatura não identificados no PDF')
    if (!numero && (ctes.length || valor)) {
      numero = String(nomeArquivo || 'fatura').replace(/\.pdf$/i, '').slice(0, 40)
      avisos.push('número da fatura não encontrado, corrija o número')
    }
    if (numero) {
      documentos.unshift({
        tipo: 'fatura',
        numero,
        data_emissao: emissao,
        data_vencimento: vencimento,
        valor_total: valor || 0,
        moeda: /\bUSD\b|US\$/.test(tudo) && !/R\$/.test(tudo) ? 'USD' : 'BRL',
        emitente_nome: nomeEmitente,
        emitente_cnpj: cnpjBeneficiario,
        ctes,
        outras_cobrancas: [],
        avisos
      })
    }
  }

  if (!documentos.some((d) => d.tipo === 'fatura')) {
    const taxas = linhas.map(linhaDeTaxa).filter(Boolean)
    const totalLinha = linhas
      .map((l) => /^TOTAL(?:\s+GERAL|\s+A\s+PAGAR)?\s*:?\s*R?\$?\s*(\d{1,3}(?:\.\d{3})*,\d{2})\s*$/i.exec(l))
      .find(Boolean)
    const total = totalLinha ? dinheiro(totalLinha[1]) : null
    const soma = taxas.reduce((acc, t) => acc + t.valor, 0)
    const somaConfere = total != null && Math.abs(soma - total) <= Math.max(1, total * 0.002)
    if (taxas.length >= 2 && somaConfere && cnpjBeneficiario && !ehNosso(cnpjBeneficiario)) {
      let numero = null
      const mNum = /(?:FATURA|INVOICE|NOTA\s+DE\s+D[EÉ]BITO|DEBIT\s+NOTE)\s*(?:N[º°o]\.?)?\s*:?\s*([A-Z]{0,4}\d[\w./-]{0,20})/i.exec(tudo)
      if (mNum) numero = mNum[1].replace(/[.,;:]+$/, '')
      const processo = (/PROCESSO\s*:?\s*([A-Z0-9][\w./-]{2,30})/i.exec(tudo) || [])[1] || null
      const bl = (/\b(?:BL|HBL|MBL|AWB|BL\/AWB|B\/L)\s*:?\s*([A-Z0-9][A-Z0-9-]{5,30})/i.exec(tudo) || [])[1] || null
      const avisos = []
      if (!numero) {
        numero = processo || String(nomeArquivo || 'fatura').replace(/\.pdf$/i, '').slice(0, 40)
        avisos.push('número da fatura não encontrado, corrija o número')
      }
      const vencimento = (depoisDoRotulo(linhas, /VENCIMENTO|VENC\.?/i, datasDa, 1) || []).slice(-1)[0] || null
      const emissao = (depoisDoRotulo(linhas, /EMISS[AÃ]O|\bDATA\b/i, datasDa, 0) || [])[0] || datasDa(tudo)[0] || null
      documentos.unshift({
        tipo: 'fatura',
        numero,
        data_emissao: emissao,
        data_vencimento: vencimento,
        valor_total: total,
        moeda: 'BRL',
        emitente_nome: nomeEmitente,
        emitente_cnpj: cnpjBeneficiario,
        referencia: [processo ? `Processo ${processo}` : null, bl ? `BL ${bl}` : null].filter(Boolean).join(' · ') || null,
        ctes: [],
        outras_cobrancas: taxas,
        avisos
      })
    }
  }

  if (!documentos.length) {
    documentos.push({
      tipo: 'outro',
      descricao: linhas.length
        ? 'não foi reconhecido como fatura, boleto ou DACTE. Digite os dados manualmente.'
        : 'PDF sem texto (provavelmente escaneado). Digite os dados manualmente.'
    })
  }
  return documentos
}

function lerPdfLocal(buffer, nomeArquivo) {
  const texto = textoDoPdf(buffer)
  return extrairDocumentos(texto, nomeArquivo)
}

module.exports = { lerPdfLocal, extrairDocumentos, linhaDeTaxa, chavesCte, chaveCteValida, cnpjValido, norm }
