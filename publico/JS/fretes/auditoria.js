import { api } from '/JS/compartilhado/api.js'
import { $, iniciarPagina, brl, num, dBR, dISO, esc, pill, avisar, normalizar, painelLateral } from '/JS/financeiro/comum.js'

const ABAS = [
  ['divergencias', 'Divergências'],
  ['ctes', 'CT-es'],
  ['faturas', 'Faturas'],
  ['boletos', 'Boletos'],
  ['arquivos', 'Arquivos recebidos'],
  ['automacao', 'Automação']
]
const GRAVIDADE = { alta: ['Grave', 'vencida'], media: ['Atenção', 'alerta'], info: ['Aviso', 'neutro'] }
const STATUS_DIV = {
  aberta: ['Aberta', 'aberto'],
  contestada: ['Contestada', 'maior'],
  aceita: ['Aceita', 'neutro'],
  resolvida: ['Resolvida', 'quitada']
}
const SITUACAO_FATURA = {
  a_conferir: ['A conferir', 'aberto'],
  conferida: ['Conferida', 'quitada'],
  contestada: ['Contestada', 'maior'],
  paga: ['Paga', 'neutro'],
  cancelada: ['Cancelada', 'neutro']
}
const ORIGEM = { upload: 'Enviado na tela', email: 'E-mail', manual: 'Digitado' }
const TAMANHO_MAXIMO = 14 * 1024 * 1024

let aba = ABAS.some(([k]) => '#' + k === location.hash) ? location.hash.slice(1) : 'divergencias'
let filtroDiv = 'pendentes'
let mostrarAvisos = false
let busca = ''
let filtroTransp = ''
let cache = { divergencias: [], ctes: [], faturas: [], boletos: [], anexos: [], transportadoras: [] }
let painel = null

const pillDe = (mapa, chave) => {
  const [t, c] = mapa[chave] || [chave || '—', 'neutro']
  return pill(t, c)
}
const lista = (v) => (Array.isArray(v) ? v : [])
const dif = (v) => (v == null ? '—' : `<span class="${Number(v) > 0 ? 'fr-dif-pos' : ''}">${brl(v)}</span>`)
const kg = (v) => (v == null ? '—' : `${num(v, 0)} kg`)

function kpi({ rotulo, valor, sub, cor }) {
  return `<div class="kpi kpi-${cor}"><span class="kpi-rotulo">${rotulo}</span><span class="kpi-valor">${valor}</span>${sub ? `<span class="kpi-sub">${sub}</span>` : ''}</div>`
}

function obterPainel(titulo) {
  painel = painelLateral('painel-fretes', titulo)
  return painel
}

async function carregarResumo() {
  const r = await api.fretes.resumo()
  if (!r || r.erro) {
    $('fr-kpis').innerHTML = `<div class="fin-aviso">${esc(r?.erro || 'Não foi possível carregar o resumo.')}</div>`
    return
  }
  const d = r.divergencias || {}
  $('fr-kpis').innerHTML = [
    kpi({
      rotulo: 'Divergências abertas',
      valor: Number(d.abertas) || 0,
      sub: Number(d.altas) ? `${d.altas} grave(s)` : 'nenhuma grave',
      cor: Number(d.abertas) ? 'vermelho' : 'verde'
    }),
    kpi({ rotulo: 'Possível cobrança indevida', valor: brl(d.valor_em_aberto), sub: 'abertas + contestadas', cor: 'laranja' }),
    kpi({ rotulo: 'Em contestação', valor: brl(d.valor_contestado), sub: `${Number(d.contestadas) || 0} item(ns)`, cor: 'roxo' }),
    kpi({
      rotulo: 'CT-es no mês',
      valor: Number(r.ctes_mes?.qtd) || 0,
      sub: brl(r.ctes_mes?.valor),
      cor: 'azul'
    })
  ].join('')
}

async function carregarAba() {
  const area = $('fr-area')
  area.innerHTML = '<p class="text-muted">Carregando...</p>'
  if (aba === 'divergencias') {
    const r = await api.fretes.divergencias(filtroDiv === 'pendentes' ? 'pendentes' : filtroDiv)
    cache.divergencias = lista(r)
    return renderDivergencias()
  }
  if (aba === 'ctes') {
    cache.ctes = lista(await api.fretes.ctes())
    return renderCtes()
  }
  if (aba === 'faturas') {
    cache.faturas = lista(await api.fretes.faturas())
    return renderFaturas()
  }
  if (aba === 'boletos') {
    cache.boletos = lista(await api.fretes.boletos())
    return renderBoletos()
  }
  if (aba === 'arquivos') {
    cache.anexos = lista(await api.fretes.anexos())
    return renderArquivos()
  }
  if (aba === 'automacao') return renderAutomacao(await api.fretes.automacao())
}

function barraBusca(placeholder, extra = '') {
  return `<div class="fin-barra">
    <input class="form-control form-control-sm busca" id="fr-busca" placeholder="${placeholder}" value="${esc(busca)}">
    ${extra}
  </div>`
}

function ligarBusca(render) {
  const el = $('fr-busca')
  if (!el) return
  el.addEventListener('input', (e) => {
    busca = e.target.value
    const pos = e.target.selectionStart
    render()
    $('fr-busca').focus()
    $('fr-busca').setSelectionRange(pos, pos)
  })
}

function seletorTransportadora(id, valor, vazio = 'Todas as transportadoras') {
  return `<select id="${id}" class="form-select form-select-sm" style="max-width:260px">
    <option value="">${vazio}</option>
    ${cache.transportadoras.map((t) => `<option value="${t.id}" ${String(valor) === String(t.id) ? 'selected' : ''}>${esc(t.nome)}</option>`).join('')}
  </select>`
}

function renderDivergencias() {
  const b = normalizar(busca)
  const itens = cache.divergencias.filter(
    (d) =>
      (mostrarAvisos || d.gravidade !== 'info') &&
      (!b || normalizar(`${d.titulo} ${d.descricao} ${d.transportadora}`).includes(b))
  )
  const avisos = cache.divergencias.filter((d) => d.gravidade === 'info').length
  const chips = [
    ['pendentes', 'Pendentes'],
    ['aberta', 'Abertas'],
    ['contestada', 'Contestadas'],
    ['aceita', 'Aceitas'],
    ['resolvida', 'Resolvidas'],
    ['todas', 'Todas']
  ]
  $('fr-area').innerHTML = `
    ${barraBusca(
      'Buscar por transportadora, CT-e, fatura...',
      `<div class="fin-chips">${chips.map(([k, t]) => `<button class="fin-chip ${filtroDiv === k ? 'ativo' : ''}" data-filtro="${k}">${t}</button>`).join('')}</div>
      ${avisos ? `<button class="fin-chip ${mostrarAvisos ? 'ativo' : ''}" id="fr-avisos" title="Itens informativos, como CT-es sem tabela cadastrada">Avisos (${avisos})</button>` : ''}
      <button class="btn btn-outline-secondary btn-sm ms-auto" id="fr-reauditar" title="Confere tudo de novo">Conferir de novo</button>`
    )}
    <div class="fin-cartao"><div class="table-responsive"><table class="fin-tabela">
      <thead><tr><th>Gravidade</th><th>O que foi encontrado</th><th>Transportadora</th><th class="num">Cobrado</th><th class="num">Esperado</th><th class="num">Diferença</th><th>Situação</th><th class="oculta-celular">Desde</th></tr></thead>
      <tbody>${
        itens.length
          ? itens
              .map(
                (d) => `<tr class="clicavel" data-div="${d.id}">
            <td>${pillDe(GRAVIDADE, d.gravidade)}</td>
            <td><div class="texto-forte">${esc(d.titulo)}</div><div class="fr-desc">${esc(d.descricao)}</div></td>
            <td>${esc(d.transportadora || '—')}</td>
            <td class="num">${d.valor_cobrado == null ? '—' : brl(d.valor_cobrado)}</td>
            <td class="num">${d.valor_esperado == null ? '—' : brl(d.valor_esperado)}</td>
            <td class="num">${dif(d.diferenca)}</td>
            <td>${pillDe(STATUS_DIV, d.status)}</td>
            <td class="oculta-celular">${dBR(d.criado_em)}</td></tr>`
              )
              .join('')
          : `<tr><td colspan="8"><div class="fin-vazio">${filtroDiv === 'pendentes' ? 'Nenhuma divergência pendente. Envie CT-es, faturas e boletos para começar a conferência.' : 'Nada encontrado com esse filtro.'}</div></td></tr>`
      }</tbody></table></div></div>`
  ligarBusca(renderDivergencias)
  document.querySelectorAll('[data-filtro]').forEach((b) =>
    b.addEventListener('click', () => {
      filtroDiv = b.dataset.filtro
      carregarAba()
    })
  )
  if ($('fr-avisos'))
    $('fr-avisos').addEventListener('click', () => {
      mostrarAvisos = !mostrarAvisos
      renderDivergencias()
    })
  $('fr-reauditar').addEventListener('click', async () => {
    const r = await api.fretes.reauditar()
    if (r?.erro) return avisar(r.erro, 'error')
    avisar(`Conferência feita: ${r.total} ponto(s) de atenção, ${r.novas} novo(s).`)
    atualizarTudo()
  })
  document
    .querySelectorAll('[data-div]')
    .forEach((tr) => tr.addEventListener('click', () => abrirDivergencia(Number(tr.dataset.div))))
}

function blocoDivergencia(d, comBotoes) {
  return `<div class="fr-div-item ${d.gravidade} ${d.status}">
    <div class="d-flex justify-content-between gap-2 flex-wrap mb-1">
      <strong>${esc(d.titulo)}</strong><span>${pillDe(GRAVIDADE, d.gravidade)} ${pillDe(STATUS_DIV, d.status)}</span>
    </div>
    <div>${esc(d.descricao)}</div>
    ${d.diferenca != null ? `<div class="mt-1 texto-sub">Diferença: ${dif(d.diferenca)}</div>` : ''}
    ${d.observacao ? `<div class="mt-1 texto-sub">Obs.: ${esc(d.observacao)}</div>` : ''}
    ${comBotoes ? `<div class="mt-2"><button class="btn btn-link btn-sm p-0" data-abrir-div="${d.id}">Tratar esta divergência</button></div>` : ''}
  </div>`
}

function ligarLinksDivergencia(listaDiv) {
  document.querySelectorAll('[data-abrir-div]').forEach((b) =>
    b.addEventListener('click', () => {
      const d = listaDiv.find((x) => x.id === Number(b.dataset.abrirDiv))
      if (d) abrirDivergencia(d.id, d)
    })
  )
}

async function abrirDivergencia(id, pronta) {
  let d = pronta || cache.divergencias.find((x) => x.id === id)
  if (!d) {
    const todas = lista(await api.fretes.divergencias('todas'))
    d = todas.find((x) => x.id === id)
  }
  if (!d) return
  const p = obterPainel(d.titulo)
  const linkDoc =
    d.documento === 'cte'
      ? 'Ver CT-e'
      : d.documento === 'fatura'
        ? 'Ver fatura'
        : d.documento === 'boleto'
          ? 'Ver boleto'
          : 'Abrir tabelas de frete'
  p.corpo.innerHTML = `
    ${blocoDivergencia(d, false)}
    <dl class="fr-dados mt-3">
      <div><dt>Transportadora</dt><dd>${esc(d.transportadora || '—')}</dd></div>
      <div><dt>Encontrada em</dt><dd>${dBR(d.criado_em)}</dd></div>
      <div><dt>Valor cobrado</dt><dd>${d.valor_cobrado == null ? '—' : brl(d.valor_cobrado)}</dd></div>
      <div><dt>Valor esperado</dt><dd>${d.valor_esperado == null ? '—' : brl(d.valor_esperado)}</dd></div>
    </dl>
    <button class="btn btn-outline-secondary btn-sm mb-3" id="d-doc">${linkDoc}</button>
    <label class="form-label">Observação (contato com a transportadora, protocolo, combinado...)</label>
    <textarea id="d-obs" class="form-control form-control-sm" rows="3">${esc(d.observacao || '')}</textarea>
    <div class="d-flex flex-wrap gap-2 mt-3">
      ${d.status !== 'contestada' ? '<button class="btn btn-pietrobon btn-sm" data-st="contestada">Marcar como contestada</button>' : ''}
      ${d.status !== 'aceita' ? '<button class="btn btn-outline-secondary btn-sm" data-st="aceita" title="A cobrança está correta ou foi combinada">Aceitar cobrança</button>' : ''}
      ${d.status !== 'aberta' ? '<button class="btn btn-outline-secondary btn-sm" data-st="aberta">Reabrir</button>' : ''}
      <button class="btn btn-outline-secondary btn-sm ms-auto" id="d-salvar-obs">Salvar observação</button>
    </div>
    <div class="texto-sub mt-3">Quando o problema some (por exemplo, a transportadora manda o CT-e corrigido), a divergência é marcada como resolvida sozinha. "Aceitar" faz o sistema parar de alertar sobre ela.</div>`
  p.corpo.querySelectorAll('[data-st]').forEach((b) =>
    b.addEventListener('click', async () => {
      const r = await api.fretes.editarDivergencia(d.id, { status: b.dataset.st, observacao: $('d-obs').value })
      if (r?.erro) return avisar(r.erro, 'error')
      p.fechar()
      avisar('Divergência atualizada.')
      atualizarTudo()
    })
  )
  $('d-salvar-obs').addEventListener('click', async () => {
    const r = await api.fretes.editarDivergencia(d.id, { observacao: $('d-obs').value })
    if (r?.erro) return avisar(r.erro, 'error')
    d.observacao = $('d-obs').value
    avisar('Observação salva.')
  })
  $('d-doc').addEventListener('click', () => {
    if (d.documento === 'cte') abrirCte(d.documento_id)
    else if (d.documento === 'fatura') abrirFatura(d.documento_id)
    else if (d.documento === 'boleto') abrirBoleto(d.documento_id)
    else location.href = `/HTML/fretes/tabelas-frete.html#t${d.documento_id}`
  })
  p.abrir()
}

function renderCtes() {
  const b = normalizar(busca)
  const itens = cache.ctes.filter(
    (c) =>
      (!filtroTransp || String(c.transportadora_id) === filtroTransp) &&
      (!b ||
        normalizar(`${c.numero} ${c.chave} ${c.transportadora} ${c.municipio_fim} ${c.uf_fim} ${c.faturas || ''}`).includes(b))
  )
  const total = itens.filter((c) => !c.cancelado).reduce((s, c) => s + Number(c.valor_total || 0), 0)
  $('fr-area').innerHTML = `
    ${barraBusca('Buscar por número, chave, destino ou fatura', `${seletorTransportadora('fr-transp', filtroTransp)}<span class="texto-sub ms-auto">${itens.length} CT-e(s) · ${brl(total)}</span>`)}
    <div class="fin-cartao"><div class="table-responsive"><table class="fin-tabela">
      <thead><tr><th>Emissão</th><th>CT-e</th><th>Transportadora</th><th class="oculta-celular">Rota</th><th class="num">Peso</th><th class="num">Valor</th><th class="oculta-celular">Fatura</th><th>Conferência</th></tr></thead>
      <tbody>${
        itens.length
          ? itens
              .map(
                (c) => `<tr class="clicavel" data-cte="${c.id}">
          <td>${dBR(c.emissao)}</td>
          <td class="texto-forte">${esc(c.numero)}${Number(c.tipo) === 1 ? ' <span class="texto-sub">compl.</span>' : ''}</td>
          <td>${esc(c.transportadora || '—')}</td>
          <td class="oculta-celular">${esc(c.municipio_inicio || '')}/${esc(c.uf_inicio || '')} → ${esc(c.municipio_fim || '')}/${esc(c.uf_fim || '')}</td>
          <td class="num">${kg(c.peso_taxado || c.peso_real)}</td>
          <td class="num">${brl(c.valor_total)}</td>
          <td class="oculta-celular">${esc(c.faturas || '—')}</td>
          <td>${c.cancelado ? pill('Cancelado', 'neutro') : Number(c.divergencias) ? pill(`${c.divergencias} divergência(s)`, 'vencida') : pill('OK', 'quitada')}</td></tr>`
              )
              .join('')
          : '<tr><td colspan="8"><div class="fin-vazio">Nenhum CT-e ainda. Envie os XMLs acima, ou ligue a caixa de e-mail na aba Automação.</div></td></tr>'
      }</tbody></table></div></div>`
  ligarBusca(renderCtes)
  $('fr-transp').addEventListener('change', (e) => {
    filtroTransp = e.target.value
    renderCtes()
  })
  document.querySelectorAll('[data-cte]').forEach((tr) => tr.addEventListener('click', () => abrirCte(Number(tr.dataset.cte))))
}

const NOME_CLASSE = {
  peso: 'Frete peso',
  valor: 'Ad valorem',
  gris: 'GRIS',
  pedagio: 'Pedágio',
  taxa: 'Taxa de despacho',
  imposto: 'Imposto',
  extra: 'Taxa extra'
}

async function abrirCte(id) {
  const p = obterPainel('CT-e')
  p.corpo.innerHTML = '<p class="text-muted">Carregando...</p>'
  p.abrir()
  const r = await api.fretes.cte(id)
  if (!r || r.erro) {
    p.corpo.innerHTML = `<div class="fin-aviso">${esc(r?.erro || 'Erro ao carregar.')}</div>`
    return
  }
  const c = r.cte
  p.titulo(`CT-e ${c.numero}${c.cancelado ? ' (cancelado)' : ''}`)
  const t = r.tabela
  p.corpo.innerHTML = `
    <dl class="fr-dados">
      <div><dt>Transportadora</dt><dd>${esc(c.emitente_nome || '—')}</dd></div>
      <div><dt>Emissão</dt><dd>${dBR(c.emissao)}</dd></div>
      <div><dt>Origem → destino</dt><dd>${esc(c.municipio_inicio || '')}/${esc(c.uf_inicio || '')} → ${esc(c.municipio_fim || '')}/${esc(c.uf_fim || '')}</dd></div>
      <div><dt>Tomador</dt><dd>${esc(c.tomador_nome || c.tomador_cnpj || '—')}</dd></div>
      <div><dt>Remetente / destinatário</dt><dd>${esc(c.remetente_nome || '—')} → ${esc(c.destinatario_nome || '—')}</dd></div>
      <div><dt>Peso real / cubado / cobrado</dt><dd>${kg(c.peso_real)} / ${kg(c.peso_cubado)} / ${kg(c.peso_taxado)}</dd></div>
      <div><dt>Valor da mercadoria</dt><dd>${brl(c.valor_carga)}</dd></div>
      <div><dt>Valor do frete</dt><dd class="texto-forte">${brl(c.valor_total)}${Number(c.icms_aliquota) ? ` <span class="texto-sub">(ICMS ${num(c.icms_aliquota)}% = ${brl(c.icms_valor)})</span>` : ''}</dd></div>
      <div><dt>Chegou por</dt><dd>${esc(ORIGEM[c.origem] || c.origem)}</dd></div>
      <div><dt>Chave</dt><dd class="fr-linha-boleto">${esc(c.chave)}</dd></div>
    </dl>

    <div class="fr-secao">O que foi cobrado</div>
    <table class="fr-mini"><thead><tr><th>Componente</th><th>Tipo</th><th class="num">Valor</th></tr></thead><tbody>
      ${r.componentes
        .map(
          (x) => `<tr><td>${esc(x.nome)}</td><td>${x.classe === 'extra' ? (x.permitida ? pill('Extra aceita', 'quitada') : pill('Extra', 'alerta')) : esc(NOME_CLASSE[x.classe] || x.classe)}</td><td class="num">${brl(x.valor)}</td></tr>`
        )
        .join('')}
      <tr><td colspan="2" class="texto-forte">Total</td><td class="num texto-forte">${brl(c.valor_total)}</td></tr>
    </tbody></table>

    <div class="fr-secao">Conferência pela tabela de frete</div>
    ${
      t
        ? `<table class="fr-mini"><tbody>
            <tr><td>Tabela usada</td><td class="num">${esc(t.descricao || 'sem nome')}</td></tr>
            <tr><td>Frete peso (${kg(t.peso)})</td><td class="num">${brl(t.partes.peso)}</td></tr>
            <tr><td>Ad valorem</td><td class="num">${brl(t.partes.valor)}</td></tr>
            <tr><td>GRIS</td><td class="num">${brl(t.partes.gris)}</td></tr>
            <tr><td>Pedágio</td><td class="num">${brl(t.partes.pedagio)}</td></tr>
            <tr><td>Taxa de despacho</td><td class="num">${brl(t.partes.taxa)}</td></tr>
            <tr><td>Subtotal</td><td class="num">${brl(t.subtotal)}</td></tr>
            ${t.icms_incluso ? '' : `<tr><td>Com ICMS ${num(t.aliquota)}% por dentro</td><td class="num">${brl(t.total)}</td></tr>`}
            <tr><td class="texto-forte">Valor esperado</td><td class="num texto-forte">${brl(t.total)}</td></tr>
          </tbody></table>`
        : '<div class="texto-sub">Nenhuma tabela de frete atende esta rota, peso e data. <a href="/HTML/fretes/tabelas-frete.html">Cadastrar tabela</a>.</div>'
    }

    <div class="fr-secao">Notas fiscais transportadas</div>
    ${
      r.notas.length
        ? `<table class="fr-mini"><thead><tr><th>NF-e</th><th class="num">Peso bruto</th><th class="num">Valor</th></tr></thead><tbody>
          ${r.notas.map((n) => (n.ausente ? `<tr><td colspan="3" class="texto-sub">${esc(n.chave.slice(25, 34).replace(/^0+/, ''))} · XML da nota não enviado (sem ele o peso não é conferido)</td></tr>` : `<tr><td>${esc(n.numero)}</td><td class="num">${kg(n.peso_bruto)}</td><td class="num">${brl(n.valor)}</td></tr>`)).join('')}
        </tbody></table>`
        : '<div class="texto-sub">O CT-e não lista NF-es.</div>'
    }

    <div class="fr-secao">Faturas</div>
    ${r.faturas.length ? r.faturas.map((f) => `<div><button class="btn btn-link btn-sm p-0" data-fatura="${f.id}">Fatura ${esc(f.numero)}</button> <span class="texto-sub">vence ${dBR(f.vencimento)}</span></div>`).join('') : '<div class="texto-sub">Ainda não apareceu em nenhuma fatura.</div>'}

    <div class="fr-secao">Divergências</div>
    ${r.divergencias.length ? r.divergencias.map((d) => blocoDivergencia(d, true)).join('') : '<div class="texto-sub">Nenhuma divergência neste CT-e.</div>'}

    <div class="d-flex gap-2 mt-4">
      ${c.anexo_id ? `<button class="btn btn-outline-secondary btn-sm" data-anexo="${c.anexo_id}">Abrir arquivo original</button>` : ''}
      <button class="btn btn-outline-danger btn-sm ms-auto" id="c-excluir">Excluir CT-e</button>
    </div>`
  ligarLinksDivergencia(r.divergencias)
  ligarAnexos(p.corpo)
  p.corpo.querySelectorAll('[data-fatura]').forEach((b) => b.addEventListener('click', () => abrirFatura(Number(b.dataset.fatura))))
  $('c-excluir').addEventListener('click', async () => {
    if (!confirm(`Excluir o CT-e ${c.numero} do sistema? Se ele vier de novo por e-mail, será importado outra vez.`)) return
    const res = await api.fretes.excluirCte(c.id)
    if (res?.erro) return avisar(res.erro, 'error')
    p.fechar()
    atualizarTudo()
  })
}

function renderFaturas() {
  const b = normalizar(busca)
  const itens = cache.faturas.filter(
    (f) =>
      (!filtroTransp || String(f.transportadora_id) === filtroTransp) &&
      (!b || normalizar(`${f.numero} ${f.transportadora}`).includes(b))
  )
  $('fr-area').innerHTML = `
    ${barraBusca('Buscar por número ou transportadora', `${seletorTransportadora('fr-transp', filtroTransp)}<button class="btn btn-pietrobon btn-sm ms-auto" id="fr-nova-fatura">+ Fatura digitada</button>`)}
    <div class="fin-cartao"><div class="table-responsive"><table class="fin-tabela">
      <thead><tr><th>Vencimento</th><th>Fatura</th><th>Transportadora</th><th class="num">Valor</th><th class="num">CT-es</th><th>Boleto</th><th>Situação</th><th>Conferência</th></tr></thead>
      <tbody>${
        itens.length
          ? itens
              .map(
                (f) => `<tr class="clicavel" data-fatura="${f.id}">
          <td>${dBR(f.vencimento)}</td>
          <td class="texto-forte">${esc(f.numero)}</td>
          <td>${esc(f.transportadora || '—')}</td>
          <td class="num">${f.moeda && f.moeda !== 'BRL' ? `${esc(f.moeda)} ${num(f.valor)}` : brl(f.valor)}</td>
          <td class="num">${Number(f.qtd_ctes_achados)}/${Number(f.qtd_ctes)}</td>
          <td>${Number(f.qtd_boletos) ? pill(Number(f.qtd_boletos) > 1 ? `${f.qtd_boletos} boletos` : 'Recebido', Number(f.qtd_boletos) > 1 ? 'vencida' : 'quitada') : pill('Sem boleto', 'neutro')}</td>
          <td>${pillDe(SITUACAO_FATURA, f.situacao)}</td>
          <td>${Number(f.divergencias) ? pill(`${f.divergencias} divergência(s)`, 'vencida') : Number(f.qtd_ctes) && Number(f.qtd_ctes) === Number(f.qtd_ctes_achados) ? pill('OK', 'quitada') : pill('Incompleta', 'alerta')}</td></tr>`
              )
              .join('')
          : '<tr><td colspan="8"><div class="fin-vazio">Nenhuma fatura ainda. Envie o PDF da fatura acima ou digite manualmente.</div></td></tr>'
      }</tbody></table></div></div>`
  ligarBusca(renderFaturas)
  $('fr-transp').addEventListener('change', (e) => {
    filtroTransp = e.target.value
    renderFaturas()
  })
  $('fr-nova-fatura').addEventListener('click', () => formFatura(null))
  document
    .querySelectorAll('tr[data-fatura]')
    .forEach((tr) => tr.addEventListener('click', () => abrirFatura(Number(tr.dataset.fatura))))
}

const textoCtes = (itens) =>
  itens.map((i) => `${i.chave_cte || i.numero_cte}${i.valor_informado != null ? ` | ${num(i.valor_informado)}` : ''}`).join('\n')
const textoOutras = (outras) => lista(outras).map((o) => `${o.descricao} | ${num(o.valor)}`).join('\n')
const lerOutras = (txt) =>
  String(txt || '')
    .split('\n')
    .map((l) => l.split('|'))
    .filter((p) => p[0].trim() && p[1])
    .map((p) => ({ descricao: p[0].trim(), valor: p[1].trim() }))

function camposFatura(f, itens) {
  return `
    <div class="row g-2">
      <div class="col-12"><label class="form-label">Transportadora</label>${seletorTransportadora('f-transp', f?.transportadora_id || '', 'Escolha...')}</div>
      <div class="col-6"><label class="form-label">Número da fatura</label><input id="f-numero" class="form-control form-control-sm" value="${esc(f?.numero || '')}"></div>
      <div class="col-6"><label class="form-label">Valor total</label><input id="f-valor" class="form-control form-control-sm" inputmode="decimal" value="${f ? num(f.valor) : ''}"></div>
      <div class="col-6"><label class="form-label">Emissão</label><input id="f-emissao" type="date" class="form-control form-control-sm" value="${dISO(f?.emissao)}"></div>
      <div class="col-6"><label class="form-label">Vencimento</label><input id="f-vencimento" type="date" class="form-control form-control-sm" value="${dISO(f?.vencimento)}"></div>
      <div class="col-12"><label class="form-label">CT-es cobrados <span class="texto-sub">(um por linha: número ou chave | valor)</span></label>
        <textarea id="f-ctes" class="form-control form-control-sm" rows="5" placeholder="12345 | 1.250,00&#10;12346 | 980,40">${esc(textoCtes(itens || []))}</textarea></div>
      <div class="col-12"><label class="form-label">Cobranças fora dos CT-es <span class="texto-sub">(descrição | valor)</span></label>
        <textarea id="f-outras" class="form-control form-control-sm" rows="2" placeholder="Estadia | 350,00">${esc(textoOutras(f?.outras_cobrancas))}</textarea></div>
    </div>`
}

function coletarFatura() {
  return {
    transportadora_id: $('f-transp').value,
    numero: $('f-numero').value,
    valor: $('f-valor').value,
    emissao: $('f-emissao').value,
    vencimento: $('f-vencimento').value,
    ctes_texto: $('f-ctes').value,
    outras_cobrancas: lerOutras($('f-outras').value)
  }
}

function formFatura() {
  const p = obterPainel('Nova fatura digitada')
  p.corpo.innerHTML = `${camposFatura(null, [])}
    ${cache.transportadoras.length ? '' : '<div class="fin-aviso mt-2">Cadastre a transportadora em "Transportadoras e tabelas" antes.</div>'}
    <div class="d-flex gap-2 mt-4"><button class="btn btn-ok-grande" id="f-salvar">Cadastrar e conferir</button></div>`
  $('f-salvar').addEventListener('click', async () => {
    const d = coletarFatura()
    if (!d.transportadora_id) return avisar('Escolha a transportadora.', 'warning')
    const r = await api.fretes.criarFatura(d)
    if (r?.erro) return avisar(r.erro, 'error')
    avisar('Fatura cadastrada e conferida.')
    abrirFatura(r.id)
    atualizarTudo()
  })
  p.abrir()
}

async function abrirFatura(id) {
  const p = obterPainel('Fatura')
  p.corpo.innerHTML = '<p class="text-muted">Carregando...</p>'
  p.abrir()
  const r = await api.fretes.fatura(id)
  if (!r || r.erro) {
    p.corpo.innerHTML = `<div class="fin-aviso">${esc(r?.erro || 'Erro ao carregar.')}</div>`
    return
  }
  const f = r.fatura
  p.titulo(`Fatura ${f.numero} · ${f.transportadora || ''}`)
  const pendentes = r.divergencias.filter((d) => d.status !== 'resolvida')
  p.corpo.innerHTML = `
    <div class="fr-secao mt-0">Divergências</div>
    ${pendentes.length ? pendentes.map((d) => blocoDivergencia(d, true)).join('') : '<div class="texto-sub mb-2">Nenhuma divergência nesta fatura, nos CT-es dela ou no boleto.</div>'}

    ${f.referencia || f.cambio_fatura ? `<dl class="fr-dados">
      ${f.referencia ? `<div><dt>Embarque</dt><dd>${esc(f.referencia)}</dd></div>` : ''}
      ${f.cambio_fatura ? `<div><dt>Câmbio da fatura / PTAX</dt><dd>${num(f.cambio_fatura, 4)} / ${f.cambio_ptax ? `${num(f.cambio_ptax, 4)} <span class="texto-sub">(${dBR(f.cambio_data)})</span>` : 'PTAX indisponível'}</dd></div>` : ''}
    </dl>` : ''}

    ${f.outras_cobrancas && f.outras_cobrancas.length ? `<div class="fr-secao">Taxas cobradas</div>
    <table class="fr-mini"><thead><tr><th>Taxa</th><th class="num">Moeda</th><th class="num">Valor R$</th></tr></thead><tbody>
      ${f.outras_cobrancas.map((o) => `<tr><td>${esc(o.descricao)}</td><td class="num">${o.moeda ? `${esc(o.moeda)} ${num(o.valor_moeda)}` : 'BRL'}</td><td class="num">${brl(o.valor)}</td></tr>`).join('')}
      <tr><td colspan="2" class="texto-forte">Total</td><td class="num texto-forte">${brl(f.outras_cobrancas.reduce((s, o) => s + Number(o.valor || 0), 0))}</td></tr>
    </tbody></table>` : ''}

    <div class="fr-secao">CT-es da fatura</div>
    ${
      r.itens.length
        ? `<table class="fr-mini"><thead><tr><th>CT-e</th><th>Destino</th><th class="num">Na fatura</th><th class="num">No CT-e</th></tr></thead><tbody>
          ${r.itens
            .map(
              (i) => `<tr>
            <td>${i.cte_id ? `<button class="btn btn-link btn-sm p-0" data-cte="${i.cte_id}">${esc(i.cte_numero)}</button>${i.cte_cancelado ? ' ' + pill('Cancelado', 'vencida') : ''}` : `${esc(i.numero_cte || i.chave_cte)} ${pill('Não chegou', 'alerta')}`}</td>
            <td>${i.cte_id ? `${esc(i.municipio_fim || '')}/${esc(i.uf_fim || '')}` : '—'}</td>
            <td class="num">${i.valor_informado == null ? '—' : brl(i.valor_informado)}</td>
            <td class="num">${i.cte_id ? brl(Number(i.cte_valor_receber) || i.cte_valor) : '—'}</td></tr>`
            )
            .join('')}
        </tbody></table>`
        : '<div class="texto-sub">Nenhum CT-e listado. Preencha abaixo para conferir.</div>'
    }

    <div class="fr-secao">Boleto</div>
    ${r.boletos.length ? r.boletos.map((b) => `<div class="mb-1"><button class="btn btn-link btn-sm p-0" data-boleto="${b.id}">${brl(b.valor)} · vence ${dBR(b.vencimento)}</button><div class="fr-linha-boleto texto-sub">${esc(b.linha_formatada)}</div></div>`).join('') : '<div class="texto-sub">Nenhum boleto ligado a esta fatura.</div>'}

    <div class="fr-secao">Dados da fatura</div>
    ${camposFatura(f, r.itens)}
    <div class="row g-2 mt-1">
      <div class="col-6"><label class="form-label">Situação</label><select id="f-situacao" class="form-select form-select-sm">
        ${Object.entries(SITUACAO_FATURA).map(([k, [t]]) => `<option value="${k}" ${f.situacao === k ? 'selected' : ''}>${t}</option>`).join('')}
      </select></div>
      <div class="col-6"><label class="form-label">Chegou por</label><input class="form-control form-control-sm" disabled value="${esc(ORIGEM[f.origem] || f.origem)}"></div>
      <div class="col-12"><label class="form-label">Observações</label><input id="f-obs" class="form-control form-control-sm" value="${esc(f.obs || '')}"></div>
    </div>
    <div class="d-flex flex-wrap gap-2 mt-4">
      <button class="btn btn-ok-grande" id="f-salvar">Salvar e conferir</button>
      ${f.anexo_id ? `<button class="btn btn-outline-secondary" data-anexo="${f.anexo_id}">Abrir PDF</button>` : ''}
      <button class="btn btn-outline-secondary ms-auto" id="f-nao-frete" title="Era um documento de venda ou outro assunto: some do sistema junto com o boleto do mesmo PDF">Não é frete</button>
      <button class="btn btn-outline-danger" id="f-excluir">Excluir</button>
    </div>`
  ligarLinksDivergencia(r.divergencias)
  ligarAnexos(p.corpo)
  p.corpo.querySelectorAll('[data-cte]').forEach((b) => b.addEventListener('click', () => abrirCte(Number(b.dataset.cte))))
  p.corpo.querySelectorAll('[data-boleto]').forEach((b) => b.addEventListener('click', () => abrirBoleto(Number(b.dataset.boleto))))
  $('f-salvar').addEventListener('click', async () => {
    const d = { ...coletarFatura(), situacao: $('f-situacao').value, obs: $('f-obs').value }
    const res = await api.fretes.editarFatura(f.id, d)
    if (res?.erro) return avisar(res.erro, 'error')
    avisar('Fatura salva e conferida.')
    abrirFatura(f.id)
    atualizarTudo()
  })
  $('f-nao-frete').addEventListener('click', async () => {
    if (!confirm(`A fatura ${f.numero} não é de frete? Ela some do sistema, junto com o boleto que veio no mesmo PDF e a transportadora, se não tiver mais nada.`)) return
    const res = await api.fretes.naoEhFrete(f.id)
    if (res?.erro) return avisar(res.erro, 'error')
    p.fechar()
    avisar(`Fatura ${f.numero} removida.`)
    atualizarTudo()
  })
  $('f-excluir').addEventListener('click', async () => {
    if (!confirm(`Excluir a fatura ${f.numero}? Os CT-es continuam no sistema.`)) return
    const res = await api.fretes.excluirFatura(f.id)
    if (res?.erro) return avisar(res.erro, 'error')
    p.fechar()
    atualizarTudo()
  })
}

function renderBoletos() {
  const b = normalizar(busca)
  const itens = cache.boletos.filter(
    (x) => !b || normalizar(`${x.linha} ${x.beneficiario_nome} ${x.transportadora} ${x.fatura_numero}`).includes(b)
  )
  $('fr-area').innerHTML = `
    ${barraBusca('Buscar por beneficiário, fatura ou linha digitável', '<button class="btn btn-pietrobon btn-sm ms-auto" id="fr-novo-boleto">+ Boleto pela linha digitável</button>')}
    <div class="fin-cartao"><div class="table-responsive"><table class="fin-tabela">
      <thead><tr><th>Vencimento</th><th class="num">Valor</th><th>Beneficiário</th><th>Fatura</th><th class="oculta-celular">Linha digitável</th><th>Conferência</th></tr></thead>
      <tbody>${
        itens.length
          ? itens
              .map(
                (x) => `<tr class="clicavel" data-boleto="${x.id}">
          <td>${dBR(x.vencimento)}</td>
          <td class="num texto-forte">${brl(x.valor)}</td>
          <td>${esc(x.beneficiario_nome || x.transportadora || '—')}</td>
          <td>${x.fatura_numero ? esc(x.fatura_numero) : pill('Sem fatura', 'alerta')}</td>
          <td class="oculta-celular fr-linha-boleto">${esc(x.linha_formatada)}</td>
          <td>${!x.valido ? pill('Linha inválida', 'vencida') : Number(x.divergencias) ? pill(`${x.divergencias} divergência(s)`, 'vencida') : pill('OK', 'quitada')}</td></tr>`
              )
              .join('')
          : '<tr><td colspan="6"><div class="fin-vazio">Nenhum boleto ainda.</div></td></tr>'
      }</tbody></table></div></div>`
  ligarBusca(renderBoletos)
  $('fr-novo-boleto').addEventListener('click', () => formBoleto())
  document
    .querySelectorAll('tr[data-boleto]')
    .forEach((tr) => tr.addEventListener('click', () => abrirBoleto(Number(tr.dataset.boleto))))
}

async function opcoesFaturas(selecionada) {
  if (!cache.faturas.length) cache.faturas = lista(await api.fretes.faturas())
  return `<option value="">Sem fatura</option>${cache.faturas
    .map(
      (f) =>
        `<option value="${f.id}" ${String(selecionada) === String(f.id) ? 'selected' : ''}>${esc(f.numero)} · ${esc(f.transportadora || '')} · ${brl(f.valor)} · vence ${dBR(f.vencimento)}</option>`
    )
    .join('')}`
}

async function formBoleto() {
  const p = obterPainel('Novo boleto')
  p.corpo.innerHTML = `
    <label class="form-label">Linha digitável ou código de barras</label>
    <input id="b-linha" class="form-control form-control-sm fr-linha-boleto" placeholder="Cole aqui os números do boleto">
    <div id="b-leitura" class="mt-2 texto-sub"></div>
    <div class="row g-2 mt-1">
      <div class="col-12"><label class="form-label">Transportadora</label>${seletorTransportadora('b-transp', '', 'Descobrir pela fatura')}</div>
      <div class="col-12"><label class="form-label">Fatura</label><select id="b-fatura" class="form-select form-select-sm">${await opcoesFaturas('')}</select></div>
    </div>
    <div class="texto-sub mt-2">Se não escolher a fatura, o sistema tenta achar pelo valor, vencimento e transportadora.</div>
    <div class="d-flex gap-2 mt-4"><button class="btn btn-ok-grande" id="b-salvar">Cadastrar e conferir</button></div>`
  let tempo = null
  $('b-linha').addEventListener('input', () => {
    clearTimeout(tempo)
    tempo = setTimeout(async () => {
      const v = $('b-linha').value.replace(/\D/g, '')
      if (v.length < 44) {
        $('b-leitura').innerHTML = v.length ? `${v.length} números digitados...` : ''
        return
      }
      const r = await api.fretes.lerBoleto(v)
      $('b-leitura').innerHTML = r.valor != null
        ? `${r.valido ? pill('Linha válida', 'quitada') : pill('Dígitos não conferem', 'vencida')} Valor <strong>${brl(r.valor)}</strong> · vencimento <strong>${dBR(r.vencimento)}</strong> · banco ${esc(r.banco)}`
        : `<span class="text-danger">${esc(r.erro || 'Não foi possível ler.')}</span>`
    }, 250)
  })
  $('b-salvar').addEventListener('click', async () => {
    const r = await api.fretes.criarBoleto({
      linha: $('b-linha').value,
      transportadora_id: $('b-transp').value,
      fatura_id: $('b-fatura').value
    })
    if (r?.erro) return avisar(r.erro, 'error')
    avisar('Boleto cadastrado e conferido.')
    p.fechar()
    atualizarTudo()
  })
  p.abrir()
  setTimeout(() => $('b-linha').focus(), 300)
}

async function abrirBoleto(id) {
  if (!cache.boletos.length || !cache.boletos.find((b) => b.id === id)) cache.boletos = lista(await api.fretes.boletos())
  const b = cache.boletos.find((x) => x.id === id)
  if (!b) return avisar('Boleto não encontrado.', 'error')
  const p = obterPainel(`Boleto ${brl(b.valor)}`)
  const todas = lista(await api.fretes.divergencias('todas')).filter(
    (d) => d.documento === 'boleto' && d.documento_id === b.id && d.status !== 'resolvida'
  )
  p.corpo.innerHTML = `
    ${todas.length ? todas.map((d) => blocoDivergencia(d, true)).join('') : ''}
    <dl class="fr-dados">
      <div><dt>Valor (código de barras)</dt><dd class="texto-forte">${brl(b.valor)}</dd></div>
      <div><dt>Vencimento</dt><dd>${dBR(b.vencimento)}</dd></div>
      <div><dt>Valor impresso</dt><dd>${b.valor_impresso == null ? '—' : brl(b.valor_impresso)}</dd></div>
      <div><dt>Banco</dt><dd>${esc(b.banco || '—')}</dd></div>
      <div><dt>Beneficiário</dt><dd>${esc(b.beneficiario_nome || '—')}${b.beneficiario_cnpj ? `<div class="texto-sub">${esc(b.beneficiario_cnpj)}</div>` : ''}</dd></div>
      <div><dt>Nº documento</dt><dd>${esc(b.numero_documento || '—')}</dd></div>
      <div style="grid-column:1/-1"><dt>Linha digitável</dt><dd class="fr-linha-boleto">${esc(b.linha_formatada)} ${b.valido ? pill('Válida', 'quitada') : pill('Dígitos não conferem', 'vencida')}</dd></div>
    </dl>
    <label class="form-label">Fatura deste boleto</label>
    <select id="b-fatura" class="form-select form-select-sm">${await opcoesFaturas(b.fatura_id || '')}</select>
    <div class="d-flex flex-wrap gap-2 mt-3">
      <button class="btn btn-ok-grande" id="b-salvar">Salvar e conferir</button>
      ${b.anexo_id ? `<button class="btn btn-outline-secondary" data-anexo="${b.anexo_id}">Abrir PDF</button>` : ''}
      <button class="btn btn-outline-secondary" id="b-copiar">Copiar linha</button>
      <button class="btn btn-outline-danger ms-auto" id="b-excluir">Excluir</button>
    </div>`
  ligarLinksDivergencia(todas)
  ligarAnexos(p.corpo)
  $('b-salvar').addEventListener('click', async () => {
    const r = await api.fretes.editarBoleto(b.id, { fatura_id: $('b-fatura').value || null })
    if (r?.erro) return avisar(r.erro, 'error')
    avisar('Boleto atualizado.')
    p.fechar()
    atualizarTudo()
  })
  $('b-copiar').addEventListener('click', () => {
    navigator.clipboard?.writeText(b.linha)
    avisar('Linha digitável copiada.')
  })
  $('b-excluir').addEventListener('click', async () => {
    if (!confirm('Excluir este boleto?')) return
    const r = await api.fretes.excluirBoleto(b.id)
    if (r?.erro) return avisar(r.erro, 'error')
    p.fechar()
    atualizarTudo()
  })
  p.abrir()
}

function renderArquivos() {
  $('fr-area').innerHTML = `
    <div class="fin-cartao"><div class="table-responsive"><table class="fin-tabela">
      <thead><tr><th>Recebido</th><th>Arquivo</th><th>Origem</th><th>O que foi lido</th></tr></thead>
      <tbody>${
        cache.anexos.length
          ? cache.anexos
              .map(
                (a) => `<tr>
          <td>${dBR(a.criado_em)}</td>
          <td><button class="btn btn-link btn-sm p-0 text-start" data-anexo="${a.id}">${esc(a.nome)}</button><div class="texto-sub">${num((a.tamanho || 0) / 1024, 0)} KB</div></td>
          <td>${esc(ORIGEM[a.origem] || a.origem)}${a.remetente ? `<div class="texto-sub">${esc(a.remetente)}</div>` : ''}${a.assunto ? `<div class="texto-sub">${esc(a.assunto)}</div>` : ''}</td>
          <td>${lista(a.resultado).map((x) => `<div class="${x.tipo === 'erro' ? 'text-danger' : ''}">${esc(x.texto)}</div>`).join('') || '—'}</td></tr>`
              )
              .join('')
          : '<tr><td colspan="4"><div class="fin-vazio">Nenhum arquivo recebido ainda.</div></td></tr>'
      }</tbody></table></div></div>`
  ligarAnexos($('fr-area'))
}

function ligarAnexos(raiz) {
  raiz.querySelectorAll('[data-anexo]').forEach((b) =>
    b.addEventListener('click', async (e) => {
      e.stopPropagation()
      const blob = await api.fretes.baixarAnexo(b.dataset.anexo)
      if (!blob) return avisar('Arquivo não encontrado.', 'error')
      const url = URL.createObjectURL(blob)
      window.open(url, '_blank')
      setTimeout(() => URL.revokeObjectURL(url), 60000)
    })
  )
}

const dataHora = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—')

function renderAutomacao(a) {
  if (!a || a.erro) {
    $('fr-area').innerHTML = `<div class="fin-aviso">${esc(a?.erro || 'Erro ao carregar.')}</div>`
    return
  }
  const estado = (ok) => (ok ? pill('Ligado', 'quitada') : pill('Desligado', 'neutro'))
  const res = (r) =>
    r
      ? Object.entries(r)
          .filter(([k]) => !['ativo', 'erros'].includes(k))
          .map(([k, v]) => `${esc(k)}: ${esc(v)}`)
          .join(' · ')
      : ''
  $('fr-area').innerHTML = `
    <div class="fr-status-grade">
      <div class="fr-status">
        <h3>Leitura de PDF ${estado(true)}</h3>
        <p class="mb-1">Lê faturas, boletos e DACTEs em PDF e tira número, vencimento, valor, CT-es cobrados e linha digitável.</p>
        <p class="texto-sub mb-0">${a.pdf.ia ? 'Usando IA (Anthropic), com a leitura própria como reserva.' : 'Leitura própria, sem custo. Funciona com PDFs gerados por sistema; PDFs escaneados (foto) precisam ser digitados. Confira os dados da fatura na primeira vez de cada transportadora.'}</p>
      </div>
      <div class="fr-status">
        <h3>Caixa de e-mail ${estado(a.email.ativo)}</h3>
        <p class="mb-1">${a.email.ativo ? `Lendo <strong>${esc(a.email.conta)}</strong> a cada hora. Só os e-mails de frete são abertos, e nada é marcado como lido nem movido.` : 'Peça às transportadoras para mandarem CT-e, fatura e boleto para um e-mail só, e configure <code>FRETES_IMAP_*</code> no Railway.'}</p>
        <p class="texto-sub mb-0">Última leitura: ${dataHora(a.email.ultima)}${a.email.resultado ? ` · ${res(a.email.resultado)}` : ''}</p>
        ${a.email.erro ? `<p class="text-danger small mb-0 mt-1">${esc(a.email.erro)}</p>` : ''}
      </div>
      <div class="fr-status">
        <h3>Conferência automática</h3>
        <p class="mb-1">De hora em hora o sistema lê o e-mail e confere tudo de novo. As divergências aparecem só nesta tela.</p>
        <p class="texto-sub mb-0">Último ciclo completo: ${dataHora(a.ciclo)}</p>
      </div>
    </div>
    <div class="d-flex gap-2 mt-3">
      <button class="btn btn-pietrobon btn-sm" id="fr-rodar">Buscar e-mails agora</button>
    </div>`
  $('fr-rodar').addEventListener('click', async (e) => {
    e.target.disabled = true
    e.target.textContent = 'Buscando...'
    const r = await api.fretes.executarAutomacao()
    if (r?.erro) avisar(r.erro, 'error')
    else if (r?.ocupado) avisar('Uma busca já está em andamento. Tente em alguns minutos.', 'warning')
    else avisar('Busca concluída.')
    atualizarTudo()
  })
}

function lerArquivo(arquivo) {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader()
    leitor.onload = () => resolve(String(leitor.result).split(',')[1] || '')
    leitor.onerror = () => reject(new Error('Não foi possível ler o arquivo.'))
    leitor.readAsDataURL(arquivo)
  })
}

async function enviarArquivos(arquivos) {
  const registro = $('fr-registro')
  const linha = (nome, html) => {
    const li = document.createElement('li')
    li.innerHTML = `<span class="fr-nome" title="${esc(nome)}">${esc(nome)}</span><span>${html}</span>`
    registro.prepend(li)
    return li
  }
  let novos = 0
  for (const arq of arquivos) {
    if (arq.size > TAMANHO_MAXIMO) {
      linha(arq.name, '<span class="erro">maior que 14 MB</span>')
      continue
    }
    const li = linha(arq.name, '<span class="ignorado">enviando...</span>')
    try {
      const conteudo = await lerArquivo(arq)
      const r = await api.fretes.enviarArquivo(arq.name, conteudo)
      if (r?.erro) {
        li.lastElementChild.innerHTML = `<span class="erro">${esc(r.erro)}</span>`
        continue
      }
      const res = lista(r.resultados)
      novos += res.filter((x) => x.novo).length
      li.lastElementChild.innerHTML =
        (r.duplicado ? '<span class="ignorado">já enviado antes · </span>' : '') +
        (res.length
          ? res
              .map((x) => `<span class="${x.tipo === 'erro' ? 'erro' : x.tipo === 'ignorado' ? 'ignorado' : 'ok'}">${esc(x.texto)}</span>`)
              .join('<br>')
          : '<span class="ignorado">nada para importar</span>')
    } catch (e) {
      li.lastElementChild.innerHTML = `<span class="erro">${esc(e.message)}</span>`
    }
  }
  if (novos) avisar(`${novos} documento(s) importado(s) e conferido(s).`)
  atualizarTudo()
}

function montarEnvio() {
  const zona = $('fr-envio')
  const input = $('fr-arquivos')
  $('fr-escolher').addEventListener('click', () => input.click())
  input.addEventListener('change', () => {
    if (input.files.length) enviarArquivos([...input.files])
    input.value = ''
  })
  ;['dragenter', 'dragover'].forEach((ev) =>
    zona.addEventListener(ev, (e) => {
      e.preventDefault()
      zona.classList.add('arrastando')
    })
  )
  ;['dragleave', 'drop'].forEach((ev) =>
    zona.addEventListener(ev, (e) => {
      e.preventDefault()
      zona.classList.remove('arrastando')
    })
  )
  zona.addEventListener('drop', (e) => {
    const arquivos = [...(e.dataTransfer?.files || [])]
    if (arquivos.length) enviarArquivos(arquivos)
  })
  $('fr-btn-fatura').addEventListener('click', () => formFatura())
  $('fr-btn-boleto').addEventListener('click', () => formBoleto())
}

async function atualizarTudo() {
  cache.faturas = []
  cache.boletos = []
  const [transportadoras] = await Promise.all([api.fretes.transportadoras(), carregarResumo()])
  cache.transportadoras = lista(transportadoras)
  await carregarAba()
}

function renderAbas() {
  document.querySelectorAll('#fr-abas button').forEach((b) => b.classList.toggle('ativo', b.dataset.aba === aba))
}

async function iniciar() {
  if (!iniciarPagina()) return
  $('conteudo-fretes').innerHTML = `
    <div class="fin-kpis" id="fr-kpis"></div>
    <div class="fr-envio" id="fr-envio">
      <div class="fr-envio-icone">📥</div>
      <div class="fr-envio-texto">
        <strong>Arraste aqui os arquivos de frete</strong>
        <span class="texto-sub">XML de CT-e e de NF-e, PDF de fatura, boleto ou DACTE, ou um ZIP com tudo. Pode mandar vários de uma vez.</span>
      </div>
      <div class="fr-envio-botoes">
        <button class="btn btn-pietrobon btn-sm" id="fr-escolher">Escolher arquivos</button>
        <button class="btn btn-outline-secondary btn-sm" id="fr-btn-fatura">Digitar fatura</button>
        <button class="btn btn-outline-secondary btn-sm" id="fr-btn-boleto">Digitar boleto</button>
      </div>
      <input type="file" id="fr-arquivos" multiple accept=".xml,.pdf,.zip,application/pdf,text/xml,application/xml,application/zip" hidden>
    </div>
    <ul class="fr-registro" id="fr-registro"></ul>
    <div class="fin-abas" id="fr-abas">${ABAS.map(([k, t]) => `<button data-aba="${k}">${t}</button>`).join('')}</div>
    <div id="fr-area"><p class="text-muted">Carregando...</p></div>`
  document.querySelectorAll('#fr-abas button').forEach((b) =>
    b.addEventListener('click', () => {
      aba = b.dataset.aba
      busca = ''
      history.replaceState(null, '', '#' + aba)
      renderAbas()
      carregarAba()
    })
  )
  renderAbas()
  montarEnvio()
  await atualizarTudo()
}

iniciar()
