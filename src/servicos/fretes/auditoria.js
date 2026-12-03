const { banco } = require('../../config/banco')
const {
  norm,
  raizCnpj,
  arred,
  escolherTabela,
  calcularPelaTabela,
  analisarComponentes,
  taxaPermitida,
  classificarComponente,
  cnpjPietrobon
} = require('./regras')

const json = (v, padrao) => {
  if (v == null) return padrao
  if (typeof v !== 'string') return v
  try {
    return JSON.parse(v)
  } catch (_) {
    return padrao
  }
}
const brl = (n) => 'R$ ' + (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const kg = (n) => (Number(n) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' kg'
const dBR = (d) => {
  if (!d) return '—'
  const s = d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)
  return s.split('-').reverse().join('/')
}
const valorDoCte = (c) => Number(c.valor_receber) || Number(c.valor_total) || 0
const TOLERANCIA_PESO = 0.02

async function carregarDados() {
  try {
    await require('./importacao').atualizarCambios()
  } catch (e) {
    console.error('Fretes · câmbio:', e.message)
  }
  await banco.query(`UPDATE frete_fatura_itens i JOIN frete_ctes c ON c.chave = i.chave_cte
    SET i.cte_id = c.id WHERE i.cte_id IS NULL AND i.chave_cte IS NOT NULL`)
  await banco.query(`UPDATE frete_fatura_itens i
    JOIN frete_faturas f ON f.id = i.fatura_id
    JOIN frete_ctes c ON c.transportadora_id = f.transportadora_id AND c.numero = i.numero_cte
    SET i.cte_id = c.id WHERE i.cte_id IS NULL AND i.numero_cte IS NOT NULL`)

  const [transportadoras] = await banco.query('SELECT * FROM frete_transportadoras')
  const [tabelas] = await banco.query('SELECT * FROM frete_tabelas WHERE ativo = 1')
  const [taxas] = await banco.query('SELECT * FROM frete_taxas_permitidas')
  const [ctes] = await banco.query(`SELECT id, chave, numero, tipo, chave_referenciada, emissao, transportadora_id,
    emitente_cnpj, emitente_nome, tomador_cnpj, tomador_nome, uf_inicio, municipio_inicio, uf_fim, municipio_fim,
    peso_real, peso_cubado, peso_taxado, valor_carga, valor_total, valor_receber, icms_aliquota, componentes, nfes, cancelado
    FROM frete_ctes`)
  const [nfes] = await banco.query('SELECT chave, numero, valor, peso_bruto FROM frete_nfes')
  const [faturas] = await banco.query('SELECT * FROM frete_faturas')
  const [itens] = await banco.query('SELECT * FROM frete_fatura_itens')
  const [boletos] = await banco.query('SELECT * FROM frete_boletos')
  ctes.forEach((c) => {
    c.componentes = json(c.componentes, [])
    c.nfes = json(c.nfes, [])
  })
  faturas.forEach((f) => (f.outras_cobrancas = json(f.outras_cobrancas, [])))
  return { transportadoras, tabelas, taxas, ctes, nfes, faturas, itens, boletos }
}

function vincularBoletos(dados) {
  const atualizacoes = []
  const faturasComBoleto = new Set(dados.boletos.filter((b) => b.fatura_id).map((b) => b.fatura_id))
  for (const b of dados.boletos) {
    if (b.fatura_id) continue
    let melhor = null
    let melhorPontos = 0
    let empate = false
    const docBoleto = String(b.numero_documento || '').replace(/\D/g, '')
    for (const f of dados.faturas) {
      let pontos = 0
      const numFatura = String(f.numero || '').replace(/\D/g, '')
      if (numFatura.length >= 3 && docBoleto.includes(numFatura)) pontos += 5
      if (b.transportadora_id && b.transportadora_id === f.transportadora_id) pontos += 2
      if (Math.abs(Number(b.valor) - Number(f.valor)) < 0.01) pontos += 3
      if (b.vencimento && f.vencimento && dBR(b.vencimento) === dBR(f.vencimento)) pontos += 2
      if (faturasComBoleto.has(f.id)) pontos -= 1
      if (pontos > melhorPontos) {
        melhor = f
        melhorPontos = pontos
        empate = false
      } else if (pontos === melhorPontos && pontos > 0) empate = true
    }
    if (melhor && melhorPontos >= 5 && !empate) {
      b.fatura_id = melhor.id
      faturasComBoleto.add(melhor.id)
      atualizacoes.push([melhor.id, b.id])
    }
  }
  return atualizacoes
}

function calcularDivergencias(dados, opcoes = {}) {
  const cnpjPietrobon = String(opcoes.cnpjPietrobon || '').replace(/\D/g, '')
  const lista = []
  const add = (d) => lista.push(d)
  const transp = new Map(dados.transportadoras.map((t) => [t.id, t]))
  const nomeT = (id) => (transp.get(id) ? transp.get(id).nome : 'transportadora não identificada')
  const permitidas = (id) => dados.taxas.filter((t) => t.transportadora_id === id)
  const nfePorChave = new Map(dados.nfes.map((n) => [n.chave, n]))
  const ctePorId = new Map(dados.ctes.map((c) => [c.id, c]))
  const ctePorChave = new Map(dados.ctes.map((c) => [c.chave, c]))
  const tabelasPorTransp = new Set(dados.tabelas.map((t) => t.transportadora_id))
  const substituidos = new Set(dados.ctes.filter((c) => c.tipo === 3 || c.tipo === 2).map((c) => c.chave_referenciada))
  const semTabela = new Map()

  for (const c of dados.ctes) {
    if (c.cancelado || c.tipo === 2 || substituidos.has(c.chave)) continue
    const rotulo = `CT-e ${c.numero} (${nomeT(c.transportadora_id)})`

    if (c.tipo === 1) {
      const original = ctePorChave.get(c.chave_referenciada)
      add({
        chave: `cte:${c.id}:complementar`,
        tipo: 'cte_complementar',
        gravidade: 'media',
        documento: 'cte',
        documento_id: c.id,
        transportadora_id: c.transportadora_id,
        titulo: 'CT-e complementar (cobrança adicional)',
        descricao: `${rotulo} complementa ${original ? `o CT-e ${original.numero}` : `o CT-e de chave ${c.chave_referenciada || '—'}`} com mais ${brl(c.valor_total)}. Confirme o motivo com a transportadora.`,
        valor_cobrado: c.valor_total,
        valor_esperado: 0,
        diferenca: c.valor_total
      })
      continue
    }

    if (cnpjPietrobon.length === 14 && c.tomador_cnpj && raizCnpj(c.tomador_cnpj) !== raizCnpj(cnpjPietrobon)) {
      add({
        chave: `cte:${c.id}:tomador`,
        tipo: 'cte_tomador',
        gravidade: 'media',
        documento: 'cte',
        documento_id: c.id,
        transportadora_id: c.transportadora_id,
        titulo: 'Tomador do frete não é a Pietrobon',
        descricao: `${rotulo} tem como tomador ${c.tomador_nome || c.tomador_cnpj}. Se o frete é do cliente (FOB), não deveria ser cobrado da Pietrobon.`,
        valor_cobrado: c.valor_total,
        valor_esperado: 0,
        diferenca: c.valor_total
      })
    }

    const analise = analisarComponentes(c.componentes, permitidas(c.transportadora_id), c.icms_aliquota)
    for (const e of analise.extras) {
      if (e.permitida) continue
      add({
        chave: `cte:${c.id}:extra:${norm(e.nome).slice(0, 60)}`,
        tipo: 'cte_taxa_extra',
        gravidade: e.valor >= 200 ? 'alta' : 'media',
        documento: 'cte',
        documento_id: c.id,
        transportadora_id: c.transportadora_id,
        titulo: `Cobrança extra: ${e.nome}`,
        descricao: e.acimaDoMaximo
          ? `${rotulo} cobra ${e.nome} de ${brl(e.valor)}, acima do máximo aceito de ${brl(e.maximo)}.`
          : `${rotulo} cobra ${e.nome} de ${brl(e.valor)}. Essa taxa não está na lista de taxas aceitas da transportadora.`,
        valor_cobrado: e.valor,
        valor_esperado: e.acimaDoMaximo ? e.maximo : 0,
        diferenca: arred(e.valor - (e.acimaDoMaximo ? e.maximo : 0))
      })
    }

    const tabela = escolherTabela(c, dados.tabelas)
    if (tabela) {
      const calc = calcularPelaTabela(c, tabela)
      const cobradoBase = arred(Number(c.valor_total) - analise.somaExtras)
      const limite = calc.total * (1 + Number(tabela.tolerancia_pct || 0) / 100) + 0.05
      if (cobradoBase > limite) {
        const dif = arred(cobradoBase - calc.total)
        add({
          chave: `cte:${c.id}:tabela`,
          tipo: 'cte_acima_tabela',
          gravidade: calc.total > 0 && dif / calc.total > 0.1 ? 'alta' : 'media',
          documento: 'cte',
          documento_id: c.id,
          transportadora_id: c.transportadora_id,
          titulo: 'Frete acima da tabela combinada',
          descricao: `${rotulo}: cobrado ${brl(cobradoBase)}${analise.somaExtras ? ` (sem contar ${brl(analise.somaExtras)} de taxas extras)` : ''}, mas pela tabela "${tabela.descricao || 'sem nome'}" o valor seria ${brl(calc.total)} (${kg(calc.peso)}, mercadoria ${brl(calc.carga)}${calc.icms_incluso ? '' : `, ICMS ${calc.aliquota}% por dentro`}).`,
          valor_cobrado: cobradoBase,
          valor_esperado: calc.total,
          diferenca: dif
        })
      }
    } else if (c.transportadora_id) {
      if (!tabelasPorTransp.has(c.transportadora_id)) {
        semTabela.set(c.transportadora_id, (semTabela.get(c.transportadora_id) || 0) + 1)
      } else {
        add({
          chave: `cte:${c.id}:sem_rota`,
          tipo: 'cte_sem_rota',
          gravidade: 'info',
          documento: 'cte',
          documento_id: c.id,
          transportadora_id: c.transportadora_id,
          titulo: 'Rota ou peso fora da tabela',
          descricao: `${rotulo} (${c.municipio_inicio || '?'}/${c.uf_inicio || '?'} → ${c.municipio_fim || '?'}/${c.uf_fim || '?'}, ${kg(c.peso_taxado || c.peso_real)}) não se encaixa em nenhuma linha da tabela de frete vigente. Não foi possível conferir o valor.`,
          valor_cobrado: c.valor_total,
          valor_esperado: null,
          diferenca: null
        })
      }
    }

    if (c.nfes.length) {
      const notas = c.nfes.map((ch) => nfePorChave.get(ch))
      if (notas.every(Boolean)) {
        const pesoNotas = notas.reduce((s, n) => s + (Number(n.peso_bruto) || 0), 0)
        const valorNotas = notas.reduce((s, n) => s + (Number(n.valor) || 0), 0)
        const pesoCte = Number(c.peso_real) || 0
        if (pesoNotas > 0 && pesoCte > pesoNotas * (1 + TOLERANCIA_PESO) + 1) {
          add({
            chave: `cte:${c.id}:peso`,
            tipo: 'cte_peso',
            gravidade: 'media',
            documento: 'cte',
            documento_id: c.id,
            transportadora_id: c.transportadora_id,
            titulo: 'Peso do CT-e maior que o das notas',
            descricao: `${rotulo} declara ${kg(pesoCte)}, mas as NF-es transportadas somam ${kg(pesoNotas)} (+${kg(pesoCte - pesoNotas)}).`,
            valor_cobrado: null,
            valor_esperado: null,
            diferenca: null
          })
        }
        if (valorNotas > 0 && Number(c.valor_carga) > valorNotas * 1.01 + 1) {
          add({
            chave: `cte:${c.id}:valor_carga`,
            tipo: 'cte_valor_carga',
            gravidade: 'media',
            documento: 'cte',
            documento_id: c.id,
            transportadora_id: c.transportadora_id,
            titulo: 'Valor da mercadoria maior que o das notas',
            descricao: `${rotulo} usa mercadoria de ${brl(c.valor_carga)}, mas as NF-es somam ${brl(valorNotas)}. Isso aumenta ad valorem e GRIS.`,
            valor_cobrado: c.valor_carga,
            valor_esperado: valorNotas,
            diferenca: arred(c.valor_carga - valorNotas)
          })
        }
      }
    }
  }

  for (const [tid, qtd] of semTabela) {
    add({
      chave: `transp:${tid}:sem_tabela`,
      tipo: 'transp_sem_tabela',
      gravidade: 'info',
      documento: 'transp',
      documento_id: tid,
      transportadora_id: tid,
      titulo: 'Transportadora sem tabela de frete',
      descricao: `${nomeT(tid)} tem ${qtd} CT-e(s) que não puderam ser conferidos contra preço combinado. Cadastre a tabela de frete para ativar essa verificação.`,
      valor_cobrado: null,
      valor_esperado: null,
      diferenca: null
    })
  }

  const porNfe = new Map()
  for (const c of dados.ctes) {
    if (c.cancelado || c.tipo !== 0 || substituidos.has(c.chave)) continue
    for (const ch of c.nfes) {
      const k = `${ch}|${c.transportadora_id}`
      if (!porNfe.has(k)) porNfe.set(k, [])
      porNfe.get(k).push(c)
    }
  }
  const paresVistos = new Set()
  for (const [k, lista2] of porNfe) {
    if (lista2.length < 2) continue
    const ordenados = [...lista2].sort((a, b) => a.id - b.id)
    const ultimo = ordenados[ordenados.length - 1]
    const par = ordenados.map((c) => c.id).join('-')
    if (paresVistos.has(par)) continue
    paresVistos.add(par)
    const nota = nfePorChave.get(k.split('|')[0])
    add({
      chave: `cte:${par}:nfe_duplicada`,
      tipo: 'cte_duplicado',
      gravidade: 'alta',
      documento: 'cte',
      documento_id: ultimo.id,
      transportadora_id: ultimo.transportadora_id,
      titulo: 'Mesma nota em mais de um CT-e',
      descricao: `A NF-e ${nota ? nota.numero : k.slice(25, 34).replace(/^0+/, '')} aparece nos CT-es ${ordenados.map((c) => c.numero).join(', ')} de ${nomeT(ultimo.transportadora_id)}. Possível cobrança em duplicidade.`,
      valor_cobrado: valorDoCte(ultimo),
      valor_esperado: 0,
      diferenca: valorDoCte(ultimo)
    })
  }

  const itensPorFatura = new Map()
  const faturasPorCte = new Map()
  for (const it of dados.itens) {
    if (!itensPorFatura.has(it.fatura_id)) itensPorFatura.set(it.fatura_id, [])
    itensPorFatura.get(it.fatura_id).push(it)
    if (it.cte_id) {
      if (!faturasPorCte.has(it.cte_id)) faturasPorCte.set(it.cte_id, new Set())
      faturasPorCte.get(it.cte_id).add(it.fatura_id)
    }
  }
  const faturaPorId = new Map(dados.faturas.map((f) => [f.id, f]))

  for (const f of dados.faturas) {
    if (f.situacao === 'cancelada') continue
    const itens = itensPorFatura.get(f.id) || []
    const rotulo = `Fatura ${f.numero} (${nomeT(f.transportadora_id)})`
    const outras = f.outras_cobrancas || []
    const somaOutras = outras.reduce((s, o) => s + (Number(o.valor) || 0), 0)

    if (!itens.length && !outras.length) {
      add({
        chave: `fat:${f.id}:sem_itens`,
        tipo: 'fatura_sem_itens',
        gravidade: 'info',
        documento: 'fatura',
        documento_id: f.id,
        transportadora_id: f.transportadora_id,
        titulo: 'Fatura sem lista de CT-es',
        descricao: `${rotulo} de ${brl(f.valor)} não informa quais CT-es está cobrando. Abra a fatura e adicione os CT-es para conferir.`,
        valor_cobrado: f.valor,
        valor_esperado: null,
        diferenca: null
      })
    }

    let todosAchados = itens.length > 0
    let somaCtes = 0
    let somaInformada = 0
    for (const it of itens) {
      somaInformada += Number(it.valor_informado) || 0
      const c = it.cte_id ? ctePorId.get(it.cte_id) : null
      if (!c) {
        todosAchados = false
        add({
          chave: `fat:${f.id}:item:${it.chave_cte || it.numero_cte}:nao_encontrado`,
          tipo: 'fatura_cte_ausente',
          gravidade: 'media',
          documento: 'fatura',
          documento_id: f.id,
          transportadora_id: f.transportadora_id,
          titulo: `CT-e ${it.numero_cte || it.chave_cte} não encontrado`,
          descricao: `${rotulo} cobra o CT-e ${it.numero_cte || it.chave_cte}${it.valor_informado != null ? ` (${brl(it.valor_informado)})` : ''}, mas o XML dele não chegou ao sistema (nem por e-mail, nem por envio na tela). Sem o CT-e não dá para conferir a cobrança.`,
          valor_cobrado: it.valor_informado,
          valor_esperado: null,
          diferenca: null
        })
        continue
      }
      somaCtes += valorDoCte(c)
      if (c.cancelado) {
        add({
          chave: `fat:${f.id}:cte:${c.id}:cancelado`,
          tipo: 'fatura_cte_cancelado',
          gravidade: 'alta',
          documento: 'fatura',
          documento_id: f.id,
          transportadora_id: f.transportadora_id,
          titulo: `CT-e cancelado cobrado: ${c.numero}`,
          descricao: `${rotulo} cobra o CT-e ${c.numero}, que foi cancelado.`,
          valor_cobrado: it.valor_informado != null ? it.valor_informado : valorDoCte(c),
          valor_esperado: 0,
          diferenca: it.valor_informado != null ? it.valor_informado : valorDoCte(c)
        })
      }
      if (it.valor_informado != null && Math.abs(Number(it.valor_informado) - valorDoCte(c)) > 0.05) {
        const dif = arred(Number(it.valor_informado) - valorDoCte(c))
        if (dif > 0) {
          add({
            chave: `fat:${f.id}:cte:${c.id}:valor`,
            tipo: 'fatura_valor_item',
            gravidade: 'alta',
            documento: 'fatura',
            documento_id: f.id,
            transportadora_id: f.transportadora_id,
            titulo: `CT-e ${c.numero} cobrado por valor maior`,
            descricao: `${rotulo} cobra ${brl(it.valor_informado)} pelo CT-e ${c.numero}, mas o CT-e é de ${brl(valorDoCte(c))}.`,
            valor_cobrado: it.valor_informado,
            valor_esperado: valorDoCte(c),
            diferenca: dif
          })
        }
      }
    }

    const somaEsperada = arred((todosAchados ? somaCtes : somaInformada) + somaOutras)
    if ((itens.length || outras.length) && Number(f.valor) - somaEsperada > 0.05) {
      add({
        chave: `fat:${f.id}:soma`,
        tipo: 'fatura_soma',
        gravidade: 'alta',
        documento: 'fatura',
        documento_id: f.id,
        transportadora_id: f.transportadora_id,
        titulo: 'Valor da fatura maior que a soma dos CT-es',
        descricao: `${rotulo} cobra ${brl(f.valor)}, mas ${todosAchados ? 'os CT-es' : 'os itens listados'}${somaOutras ? ' e as cobranças avulsas' : ''} somam ${brl(somaEsperada)}.`,
        valor_cobrado: f.valor,
        valor_esperado: somaEsperada,
        diferenca: arred(Number(f.valor) - somaEsperada)
      })
    }

    const taxasDaTransp = permitidas(f.transportadora_id)
    const numerario = !itens.length && outras.length > 0
    if (numerario && !taxasDaTransp.length) {
      add({
        chave: `fat:${f.id}:taxas_sem_cadastro`,
        tipo: 'fatura_taxas_sem_cadastro',
        gravidade: 'info',
        documento: 'fatura',
        documento_id: f.id,
        transportadora_id: f.transportadora_id,
        titulo: `${outras.length} taxas sem cadastro para conferir`,
        descricao: `${rotulo} cobra ${outras.map((o) => `${o.descricao} (${brl(o.valor)})`).join(', ')}. Cadastre as taxas aceitas de ${nomeT(f.transportadora_id)}, com o valor máximo de cada uma, para o sistema apontar taxas novas ou acima do combinado.`,
        valor_cobrado: f.valor,
        valor_esperado: null,
        diferenca: null
      })
    } else {
      outras.forEach((o, i) => {
        const r = taxaPermitida(o.descricao, o.valor, taxasDaTransp, { moeda: o.moeda, valor_moeda: o.valor_moeda })
        if (r.permitida) return
        const emMoeda = r.acimaDoMaximo && r.moeda && r.moeda !== 'BRL'
        const esperado = r.acimaDoMaximo ? (emMoeda ? arred((r.maximo * Number(o.valor)) / Number(o.valor_moeda)) : r.maximo) : 0
        add({
          chave: `fat:${f.id}:outra:${i}:${norm(o.descricao).slice(0, 40)}`,
          tipo: 'fatura_cobranca_avulsa',
          gravidade: Number(o.valor) - esperado >= 200 ? 'alta' : 'media',
          documento: 'fatura',
          documento_id: f.id,
          transportadora_id: f.transportadora_id,
          titulo: r.acimaDoMaximo ? `Taxa acima do combinado: ${o.descricao}` : numerario ? `Taxa não cadastrada: ${o.descricao}` : `Cobrança avulsa na fatura: ${o.descricao}`,
          descricao: r.acimaDoMaximo
            ? `${rotulo} cobra ${o.descricao} de ${emMoeda ? `${r.moeda} ${Number(o.valor_moeda).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : brl(o.valor)}, acima do máximo aceito de ${emMoeda ? `${r.moeda} ${r.maximo.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : brl(r.maximo)}.`
            : numerario
              ? `${rotulo} cobra "${o.descricao}" de ${brl(o.valor)}, que não está entre as taxas aceitas de ${nomeT(f.transportadora_id)}.`
              : `${rotulo} inclui "${o.descricao}" de ${brl(o.valor)}, fora dos CT-es.`,
          valor_cobrado: o.valor,
          valor_esperado: esperado,
          diferenca: arred(Number(o.valor) - esperado)
        })
      })
    }

    if (Number(f.cambio_fatura) > 0 && Number(f.cambio_ptax) > 0) {
      const tolerancia = Number(process.env.FRETES_TOLERANCIA_CAMBIO_PCT || 3)
      const excesso = Number(f.cambio_fatura) / Number(f.cambio_ptax) - 1
      if (excesso * 100 > tolerancia) {
        const emMoeda = outras
          .filter((o) => o.moeda && o.moeda !== 'BRL' && Math.abs(Number(o.fator) - Number(f.cambio_fatura)) < 0.0001)
          .reduce((acc, o) => acc + (Number(o.valor_moeda) || 0), 0)
        const dif = arred(emMoeda * (Number(f.cambio_fatura) - Number(f.cambio_ptax)))
        add({
          chave: `fat:${f.id}:cambio`,
          tipo: 'fatura_cambio',
          gravidade: dif >= 200 ? 'alta' : 'media',
          documento: 'fatura',
          documento_id: f.id,
          transportadora_id: f.transportadora_id,
          titulo: `Câmbio ${(excesso * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% acima da PTAX`,
          descricao: `${rotulo} converte as taxas em moeda estrangeira a ${Number(f.cambio_fatura).toLocaleString('pt-BR', { minimumFractionDigits: 4 })}, mas a PTAX de venda de referência (a maior entre o dia da fatura e o dia útil anterior, ${dBR(f.cambio_data)}) era ${Number(f.cambio_ptax).toLocaleString('pt-BR', { minimumFractionDigits: 4 })}. Tolerância: ${tolerancia}%.`,
          valor_cobrado: f.valor,
          valor_esperado: arred(Number(f.valor) - dif),
          diferenca: dif
        })
      }
    }
  }

  const porReferencia = new Map()
  for (const f of dados.faturas) {
    if (f.situacao === 'cancelada' || !f.referencia) continue
    const bl = /BL\s+(\S+)/.exec(f.referencia)
    const chaveRef = `${f.transportadora_id}|${bl ? bl[1] : f.referencia}`
    if (!porReferencia.has(chaveRef)) porReferencia.set(chaveRef, [])
    porReferencia.get(chaveRef).push(f)
  }
  for (const [, lista] of porReferencia) {
    if (lista.length < 2) continue
    const ordenadas = [...lista].sort((a, b) => a.id - b.id)
    const ultima = ordenadas[ordenadas.length - 1]
    add({
      chave: `fat:${ordenadas.map((f) => f.id).join('-')}:mesma_referencia`,
      tipo: 'fatura_mesma_referencia',
      gravidade: 'media',
      documento: 'fatura',
      documento_id: ultima.id,
      transportadora_id: ultima.transportadora_id,
      titulo: 'Mesmo embarque em mais de uma fatura',
      descricao: `As faturas ${ordenadas.map((f) => f.numero).join(', ')} de ${nomeT(ultima.transportadora_id)} são do mesmo embarque (${ultima.referencia}). Confira se não é cobrança repetida.`,
      valor_cobrado: ultima.valor,
      valor_esperado: null,
      diferenca: null
    })
  }

  for (const [cteId, faturasSet] of faturasPorCte) {
    const ativas = [...faturasSet].map((id) => faturaPorId.get(id)).filter((f) => f && f.situacao !== 'cancelada')
    if (ativas.length < 2) continue
    const c = ctePorId.get(cteId)
    const ultima = ativas.sort((a, b) => a.id - b.id)[ativas.length - 1]
    add({
      chave: `cte:${cteId}:faturas`,
      tipo: 'fatura_cte_duplicado',
      gravidade: 'alta',
      documento: 'fatura',
      documento_id: ultima.id,
      transportadora_id: ultima.transportadora_id,
      titulo: `CT-e ${c ? c.numero : cteId} cobrado em mais de uma fatura`,
      descricao: `O CT-e ${c ? c.numero : cteId} aparece nas faturas ${ativas.map((f) => f.numero).join(', ')}.`,
      valor_cobrado: c ? valorDoCte(c) : null,
      valor_esperado: 0,
      diferenca: c ? valorDoCte(c) : null
    })
  }

  const boletosPorFatura = new Map()
  for (const b of dados.boletos) {
    const rotulo = `Boleto de ${brl(b.valor)}${b.beneficiario_nome ? ` (${b.beneficiario_nome})` : ''}`
    if (!b.valido) {
      add({
        chave: `bol:${b.id}:linha`,
        tipo: 'boleto_invalido',
        gravidade: 'alta',
        documento: 'boleto',
        documento_id: b.id,
        transportadora_id: b.transportadora_id,
        titulo: 'Linha digitável inválida',
        descricao: `${rotulo}: os dígitos verificadores da linha digitável não conferem. Pode ter erro de leitura ou o boleto pode ter sido adulterado. Confira antes de pagar.`,
        valor_cobrado: b.valor,
        valor_esperado: null,
        diferenca: null
      })
    }
    if (b.valor_impresso != null && Number(b.valor) > 0 && Math.abs(Number(b.valor_impresso) - Number(b.valor)) > 0.01) {
      add({
        chave: `bol:${b.id}:valor_impresso`,
        tipo: 'boleto_valor_impresso',
        gravidade: 'alta',
        documento: 'boleto',
        documento_id: b.id,
        transportadora_id: b.transportadora_id,
        titulo: 'Valor impresso diferente do código de barras',
        descricao: `${rotulo}: o valor impresso é ${brl(b.valor_impresso)}, mas o código de barras cobra ${brl(b.valor)}. Sinal de boleto adulterado.`,
        valor_cobrado: b.valor,
        valor_esperado: b.valor_impresso,
        diferenca: arred(Number(b.valor) - Number(b.valor_impresso))
      })
    }
    const f = b.fatura_id ? faturaPorId.get(b.fatura_id) : null
    if (!f) {
      add({
        chave: `bol:${b.id}:sem_fatura`,
        tipo: 'boleto_sem_fatura',
        gravidade: 'media',
        documento: 'boleto',
        documento_id: b.id,
        transportadora_id: b.transportadora_id,
        titulo: 'Boleto sem fatura correspondente',
        descricao: `${rotulo}, vencimento ${dBR(b.vencimento)}, não foi ligado a nenhuma fatura. Envie a fatura ou ligue o boleto manualmente.`,
        valor_cobrado: b.valor,
        valor_esperado: null,
        diferenca: null
      })
      continue
    }
    if (!boletosPorFatura.has(f.id)) boletosPorFatura.set(f.id, [])
    boletosPorFatura.get(f.id).push(b)
    if (Math.abs(Number(b.valor) - Number(f.valor)) > 0.05) {
      const dif = arred(Number(b.valor) - Number(f.valor))
      add({
        chave: `bol:${b.id}:valor`,
        tipo: 'boleto_valor',
        gravidade: dif > 0 ? 'alta' : 'info',
        documento: 'boleto',
        documento_id: b.id,
        transportadora_id: b.transportadora_id || f.transportadora_id,
        titulo: dif > 0 ? 'Boleto maior que a fatura' : 'Boleto menor que a fatura',
        descricao: `${rotulo} está ligado à fatura ${f.numero} de ${brl(f.valor)} (diferença de ${brl(dif)}).`,
        valor_cobrado: b.valor,
        valor_esperado: f.valor,
        diferenca: dif
      })
    }
    if (b.vencimento && f.vencimento && dBR(b.vencimento) !== dBR(f.vencimento)) {
      add({
        chave: `bol:${b.id}:vencimento`,
        tipo: 'boleto_vencimento',
        gravidade: 'info',
        documento: 'boleto',
        documento_id: b.id,
        transportadora_id: b.transportadora_id || f.transportadora_id,
        titulo: 'Vencimento do boleto diferente da fatura',
        descricao: `${rotulo} vence em ${dBR(b.vencimento)}, mas a fatura ${f.numero} vence em ${dBR(f.vencimento)}.`,
        valor_cobrado: null,
        valor_esperado: null,
        diferenca: null
      })
    }
    const t = transp.get(f.transportadora_id)
    if (b.beneficiario_cnpj && t && t.cnpj_raiz && raizCnpj(b.beneficiario_cnpj) !== t.cnpj_raiz) {
      add({
        chave: `bol:${b.id}:beneficiario`,
        tipo: 'boleto_beneficiario',
        gravidade: 'media',
        documento: 'boleto',
        documento_id: b.id,
        transportadora_id: f.transportadora_id,
        titulo: 'Beneficiário do boleto é outra empresa',
        descricao: `${rotulo}: o beneficiário (CNPJ ${b.beneficiario_cnpj}) não é ${t.nome}. Pode ser um banco/fundo que comprou a cobrança, ou uma fraude. Confirme com a transportadora antes de pagar.`,
        valor_cobrado: b.valor,
        valor_esperado: null,
        diferenca: null
      })
    }
  }
  for (const [fid, bs] of boletosPorFatura) {
    if (bs.length < 2) continue
    const f = faturaPorId.get(fid)
    add({
      chave: `fat:${fid}:boletos`,
      tipo: 'fatura_boletos_duplicados',
      gravidade: 'alta',
      documento: 'fatura',
      documento_id: fid,
      transportadora_id: f.transportadora_id,
      titulo: 'Mais de um boleto para a mesma fatura',
      descricao: `A fatura ${f.numero} tem ${bs.length} boletos (${bs.map((b) => brl(b.valor)).join(', ')}). Pague só um, ou confirme se é parcelamento.`,
      valor_cobrado: arred(bs.reduce((s, b) => s + Number(b.valor), 0)),
      valor_esperado: f.valor,
      diferenca: arred(bs.reduce((s, b) => s + Number(b.valor), 0) - Number(f.valor))
    })
  }

  return lista
}

let execucaoAtual = null

async function auditarTudo() {
  if (execucaoAtual) return execucaoAtual
  execucaoAtual = (async () => {
    const dados = await carregarDados()
    for (const [faturaId, boletoId] of vincularBoletos(dados)) {
      await banco.query('UPDATE frete_boletos SET fatura_id = ? WHERE id = ? AND fatura_id IS NULL', [faturaId, boletoId])
    }
    const divergencias = calcularDivergencias(dados, { cnpjPietrobon: cnpjPietrobon() })
    const [existentes] = await banco.query('SELECT chave FROM frete_divergencias')
    const jaExistiam = new Set(existentes.map((e) => e.chave))
    let novas = 0
    for (const d of divergencias) {
      await banco.query(
        `INSERT INTO frete_divergencias
          (chave, tipo, gravidade, documento, documento_id, transportadora_id, titulo, descricao, valor_cobrado, valor_esperado, diferenca)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
          tipo = VALUES(tipo), gravidade = VALUES(gravidade), documento = VALUES(documento), documento_id = VALUES(documento_id),
          transportadora_id = VALUES(transportadora_id), titulo = VALUES(titulo), descricao = VALUES(descricao),
          valor_cobrado = VALUES(valor_cobrado), valor_esperado = VALUES(valor_esperado), diferenca = VALUES(diferenca),
          notificado = IF(status = 'resolvida', 0, notificado),
          resolvido_em = IF(status = 'resolvida', NULL, resolvido_em),
          status = IF(status = 'resolvida', 'aberta', status)`,
        [
          d.chave.slice(0, 190),
          d.tipo,
          d.gravidade,
          d.documento,
          d.documento_id,
          d.transportadora_id || null,
          d.titulo.slice(0, 255),
          d.descricao,
          d.valor_cobrado == null ? null : arred(d.valor_cobrado),
          d.valor_esperado == null ? null : arred(d.valor_esperado),
          d.diferenca == null ? null : arred(d.diferenca)
        ]
      )
      if (!jaExistiam.has(d.chave.slice(0, 190))) novas++
    }
    const chaves = divergencias.map((d) => d.chave.slice(0, 190))
    if (chaves.length) {
      await banco.query(
        `UPDATE frete_divergencias SET resolvido_em = NOW(), status = 'resolvida'
         WHERE status IN ('aberta', 'contestada') AND chave NOT IN (?)`,
        [chaves]
      )
    } else {
      await banco.query(
        `UPDATE frete_divergencias SET resolvido_em = NOW(), status = 'resolvida' WHERE status IN ('aberta', 'contestada')`
      )
    }
    return { total: divergencias.length, novas }
  })()
  try {
    return await execucaoAtual
  } finally {
    execucaoAtual = null
  }
}

async function detalharCte(id) {
  const [[c]] = await banco.query('SELECT * FROM frete_ctes WHERE id = ?', [id])
  if (!c) return null
  delete c.xml
  c.componentes = json(c.componentes, [])
  c.nfes = json(c.nfes, [])
  const [tabelas] = await banco.query('SELECT * FROM frete_tabelas WHERE ativo = 1 AND transportadora_id = ?', [c.transportadora_id])
  const [taxas] = await banco.query('SELECT * FROM frete_taxas_permitidas WHERE transportadora_id = ?', [c.transportadora_id])
  const tabela = escolherTabela(c, tabelas)
  const analise = analisarComponentes(c.componentes, taxas, c.icms_aliquota)
  const [notas] = c.nfes.length ? await banco.query('SELECT * FROM frete_nfes WHERE chave IN (?)', [c.nfes]) : [[]]
  const [faturas] = await banco.query(
    `SELECT f.id, f.numero, f.valor, f.vencimento, i.valor_informado FROM frete_fatura_itens i
     JOIN frete_faturas f ON f.id = i.fatura_id WHERE i.cte_id = ?`,
    [id]
  )
  const [divergencias] = await banco.query(
    `SELECT * FROM frete_divergencias WHERE documento = 'cte' AND documento_id = ? ORDER BY status = 'resolvida', id DESC`,
    [id]
  )
  return {
    cte: c,
    tabela: tabela ? { id: tabela.id, descricao: tabela.descricao, ...calcularPelaTabela(c, tabela) } : null,
    componentes: c.componentes.map((x) => ({
      ...x,
      classe: classificarComponente(x.nome),
      permitida: analise.extras.find((e) => e.nome === x.nome)?.permitida ?? null
    })),
    notas: c.nfes.map((ch) => notas.find((n) => n.chave === ch) || { chave: ch, ausente: true }),
    faturas,
    divergencias
  }
}

module.exports = { auditarTudo, calcularDivergencias, vincularBoletos, detalharCte }
