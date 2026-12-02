const DIA = 24 * 60 * 60 * 1000
const BASE_ANTIGA = Date.UTC(1997, 9, 7)
const BASE_NOVA = Date.UTC(2025, 1, 22)

const so = (v) => String(v || '').replace(/\D/g, '')

function modulo10(numeros) {
  let soma = 0
  let peso = 2
  for (let i = numeros.length - 1; i >= 0; i--) {
    let p = Number(numeros[i]) * peso
    if (p > 9) p = Math.floor(p / 10) + (p % 10)
    soma += p
    peso = peso === 2 ? 1 : 2
  }
  const resto = soma % 10
  return resto === 0 ? 0 : 10 - resto
}

function modulo11Barras(numeros) {
  let soma = 0
  let peso = 2
  for (let i = numeros.length - 1; i >= 0; i--) {
    soma += Number(numeros[i]) * peso
    peso = peso === 9 ? 2 : peso + 1
  }
  const dv = 11 - (soma % 11)
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv
}

function linhaParaBarras(l) {
  return l.slice(0, 4) + l[32] + l.slice(33, 47) + l.slice(4, 9) + l.slice(10, 20) + l.slice(21, 31)
}

function barrasParaLinha(b) {
  const c1 = b.slice(0, 4) + b.slice(19, 24)
  const c2 = b.slice(24, 34)
  const c3 = b.slice(34, 44)
  return c1 + modulo10(c1) + c2 + modulo10(c2) + c3 + modulo10(c3) + b[4] + b.slice(5, 19)
}

function dataDoFator(fator, referencia) {
  if (!fator) return null
  const ref = referencia ? Date.parse(referencia) : Date.now()
  const candidatos = [BASE_ANTIGA + fator * DIA]
  if (fator >= 1000) candidatos.push(BASE_NOVA + (fator - 1000) * DIA)
  candidatos.sort((a, b) => Math.abs(a - ref) - Math.abs(b - ref))
  return new Date(candidatos[0]).toISOString().slice(0, 10)
}

function lerBoleto(entrada, referencia) {
  const d = so(entrada)
  let linha
  let barras
  if (d.length === 47) {
    linha = d
    barras = linhaParaBarras(d)
  } else if (d.length === 44 && d[0] !== '8') {
    barras = d
    linha = barrasParaLinha(d)
  } else if (d.length === 48 || (d.length === 44 && d[0] === '8')) {
    return { valido: false, tipo: 'arrecadacao', linha: d, erro: 'Guia de arrecadação (concessionária/tributo), não é boleto bancário.' }
  } else {
    return { valido: false, linha: d, erro: 'A linha digitável precisa ter 47 números.' }
  }

  const camposOk =
    modulo10(linha.slice(0, 9)) === Number(linha[9]) &&
    modulo10(linha.slice(10, 20)) === Number(linha[20]) &&
    modulo10(linha.slice(21, 31)) === Number(linha[31])
  const dvGeralOk = modulo11Barras(barras.slice(0, 4) + barras.slice(5)) === Number(barras[4])
  const fator = Number(barras.slice(5, 9))
  const valor = Number(barras.slice(9, 19)) / 100

  return {
    valido: camposOk && dvGeralOk,
    erro: camposOk && dvGeralOk ? null : 'Dígitos verificadores não conferem: a linha pode ter sido digitada errada ou adulterada.',
    tipo: 'bancario',
    linha,
    barras,
    banco: linha.slice(0, 3),
    valor,
    vencimento: dataDoFator(fator, referencia)
  }
}

function formatarLinha(l) {
  const d = so(l)
  if (d.length !== 47) return d
  return `${d.slice(0, 5)}.${d.slice(5, 10)} ${d.slice(10, 15)}.${d.slice(15, 21)} ${d.slice(21, 26)}.${d.slice(26, 32)} ${d[32]} ${d.slice(33)}`
}

module.exports = { lerBoleto, formatarLinha, barrasParaLinha, linhaParaBarras, modulo10, modulo11Barras }
