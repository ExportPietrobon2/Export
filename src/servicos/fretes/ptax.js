const cache = new Map()

const paraBcb = (iso) => {
  const [a, m, d] = iso.split('-')
  return `${m}-${d}-${a}`
}

async function ptaxVenda(dataIso, moeda = 'USD') {
  const data = /^\d{4}-\d{2}-\d{2}$/.test(String(dataIso || '')) ? dataIso : new Date().toISOString().slice(0, 10)
  const chave = `${moeda}:${data}`
  if (cache.has(chave)) return cache.get(chave)
  const ini = new Date(data + 'T12:00:00Z')
  ini.setUTCDate(ini.getUTCDate() - 10)
  const iniIso = ini.toISOString().slice(0, 10)
  const url =
    moeda === 'USD'
      ? `https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)?@dataInicial='${paraBcb(iniIso)}'&@dataFinalCotacao='${paraBcb(data)}'&$top=100&$orderby=dataHoraCotacao%20desc&$format=json`
      : `https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)?@moeda='${moeda}'&@dataInicial='${paraBcb(iniIso)}'&@dataFinalCotacao='${paraBcb(data)}'&$top=100&$orderby=dataHoraCotacao%20desc&$filter=tipoBoletim%20eq%20'Fechamento'&$format=json`
  const controle = new AbortController()
  const tempo = setTimeout(() => controle.abort(), 15000)
  try {
    const r = await fetch(url, { signal: controle.signal })
    if (!r.ok) return null
    const j = await r.json()
    const c = (j && j.value && j.value[0]) || null
    if (!c) return null
    const out = { taxa: Number(c.cotacaoVenda), data: String(c.dataHoraCotacao || '').slice(0, 10) }
    cache.set(chave, out)
    return out
  } catch (_) {
    return null
  } finally {
    clearTimeout(tempo)
  }
}

async function cambioReferencia(dataIso, moeda = 'USD') {
  const data = /^\d{4}-\d{2}-\d{2}$/.test(String(dataIso || '')) ? dataIso : new Date().toISOString().slice(0, 10)
  const anterior = new Date(data + 'T12:00:00Z')
  anterior.setUTCDate(anterior.getUTCDate() - 1)
  const [doDia, doDiaAnterior] = await Promise.all([ptaxVenda(data, moeda), ptaxVenda(anterior.toISOString().slice(0, 10), moeda)])
  const candidatos = [doDia, doDiaAnterior].filter((c) => c && c.taxa > 0)
  if (!candidatos.length) return null
  return candidatos.sort((a, b) => b.taxa - a.taxa)[0]
}

module.exports = { ptaxVenda, cambioReferencia }
