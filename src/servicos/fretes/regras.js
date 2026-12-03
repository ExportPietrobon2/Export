const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')

const CNPJ_PIETROBON_PADRAO = '97580260000115'
const cnpjPietrobon = () => String(process.env.PIETROBON_CNPJ || CNPJ_PIETROBON_PADRAO).replace(/\D/g, '')

const raizCnpj = (c) => String(c || '').replace(/\D/g, '').slice(0, 8)

const arred = (n) => Math.round((Number(n) || 0) * 100) / 100

function classificarComponente(nome) {
  const n = norm(nome)
  if (!n) return 'extra'
  if (/ICMS|IMPOSTO|TRIBUT/.test(n)) return 'imposto'
  if (/ADVALOREM|ADVAL|^ADV$|FRETEVALOR|FRETEADV|SEGURO|^VALOR$/.test(n)) return 'valor'
  if (/GRIS/.test(n)) return 'gris'
  if (/PEDAGIO|PEDAG/.test(n)) return 'pedagio'
  if (/DESPACHO|^TAS$|^CAT$|SECCAT|^SEC$|EMISSAO|TXCTE|TAXACTE|TAXAFIXA/.test(n)) return 'taxa'
  if (/PESO|^FRETE$|^FRETEPESO|^TARIFA|^FRETEBASE|^FRETEMINIMO|^FRETECOMBINADO|^FRETETOTAL|^VALORFRETE$/.test(n)) return 'peso'
  return 'extra'
}

const NOMES_CLASSE = {
  peso: 'Frete peso',
  valor: 'Ad valorem',
  gris: 'GRIS',
  pedagio: 'Pedágio',
  taxa: 'Taxa de despacho',
  imposto: 'Imposto',
  extra: 'Extra'
}

function taxaPermitida(nome, valor, permitidas, extra = {}) {
  const n = norm(nome)
  const regra = (permitidas || [])
    .filter((t) => {
      const p = norm(t.nome)
      return p && (n.includes(p) || p.includes(n))
    })
    .sort((a, b) => norm(b.nome).length - norm(a.nome).length)[0]
  if (!regra) return { permitida: false }
  if (regra.valor_maximo == null) return { permitida: true }
  const moedaRegra = String(regra.moeda || 'BRL').toUpperCase()
  const usarMoeda = moedaRegra !== 'BRL' && String(extra.moeda || '').toUpperCase() === moedaRegra && extra.valor_moeda != null
  const comparado = usarMoeda ? Number(extra.valor_moeda) : Number(valor)
  if (comparado > Number(regra.valor_maximo) + 0.009) {
    return { permitida: false, acimaDoMaximo: true, maximo: Number(regra.valor_maximo), moeda: usarMoeda ? moedaRegra : 'BRL', comparado }
  }
  return { permitida: true }
}

const isoData = (v) => {
  if (!v) return null
  if (v instanceof Date) return isNaN(v) ? null : v.toISOString().slice(0, 10)
  return String(v).slice(0, 10)
}

function escolherTabela(cte, tabelas) {
  const data = isoData(cte.emissao)
  const peso = Number(cte.peso_taxado || cte.peso_real || 0)
  let melhor = null
  let melhorPontos = -1
  for (const t of tabelas || []) {
    if (!t.ativo || t.transportadora_id !== cte.transportadora_id) continue
    const ini = isoData(t.vigencia_inicio)
    const fim = isoData(t.vigencia_fim)
    if (data && ini && data < ini) continue
    if (data && fim && data > fim) continue
    if (t.uf_origem && t.uf_origem !== cte.uf_inicio) continue
    if (t.uf_destino && t.uf_destino !== cte.uf_fim) continue
    if (t.cidade_origem && norm(t.cidade_origem) !== norm(cte.municipio_inicio)) continue
    if (t.cidade_destino && norm(t.cidade_destino) !== norm(cte.municipio_fim)) continue
    if (t.peso_min != null && peso < Number(t.peso_min)) continue
    if (t.peso_max != null && Number(t.peso_max) > 0 && peso > Number(t.peso_max)) continue
    const pontos =
      (t.cidade_destino ? 8 : 0) +
      (t.uf_destino ? 4 : 0) +
      (t.cidade_origem ? 2 : 0) +
      (t.uf_origem ? 1 : 0) +
      (t.peso_min != null || t.peso_max != null ? 1 : 0)
    if (pontos > melhorPontos) {
      melhor = t
      melhorPontos = pontos
    }
  }
  return melhor
}

function calcularPelaTabela(cte, t) {
  const peso = Number(cte.peso_taxado || cte.peso_real || 0)
  const carga = Number(cte.valor_carga || 0)
  const partes = {
    peso: Math.max(peso * Number(t.valor_kg || 0) + Number(t.valor_fixo || 0), Number(t.frete_minimo || 0)),
    valor: (carga * Number(t.ad_valorem_pct || 0)) / 100,
    gris: carga > 0 || Number(t.gris_minimo) > 0 ? Math.max((carga * Number(t.gris_pct || 0)) / 100, Number(t.gris_minimo || 0)) : 0,
    pedagio: Number(t.pedagio_100kg || 0) > 0 ? Math.ceil(peso / 100) * Number(t.pedagio_100kg) : 0,
    taxa: Number(t.taxa_despacho || 0)
  }
  Object.keys(partes).forEach((k) => (partes[k] = arred(partes[k])))
  const subtotal = arred(Object.values(partes).reduce((s, v) => s + v, 0))
  const aliquota = Number(cte.icms_aliquota || 0)
  const comImposto = !Number(t.icms_incluso) && aliquota > 0 && aliquota < 100 ? arred(subtotal / (1 - aliquota / 100)) : subtotal
  return { partes, subtotal, total: comImposto, aliquota, icms_incluso: !!Number(t.icms_incluso), peso, carga }
}

function analisarComponentes(componentes, permitidas, aliquota) {
  const extras = []
  const porClasse = {}
  for (const c of componentes || []) {
    const classe = classificarComponente(c.nome)
    porClasse[classe] = arred((porClasse[classe] || 0) + Number(c.valor || 0))
    if (classe === 'extra' && Number(c.valor) > 0) {
      const p = taxaPermitida(c.nome, c.valor, permitidas)
      extras.push({ nome: c.nome, valor: Number(c.valor), ...p })
    }
  }
  const somaExtras = extras.reduce((s, e) => s + e.valor, 0)
  return { extras, porClasse, somaExtras: arred(somaExtras), aliquota }
}

module.exports = {
  norm,
  cnpjPietrobon,
  isoData,
  raizCnpj,
  arred,
  classificarComponente,
  NOMES_CLASSE,
  taxaPermitida,
  escolherTabela,
  calcularPelaTabela,
  analisarComponentes
}
