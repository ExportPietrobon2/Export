import { api } from '/JS/compartilhado/api.js'
import { $, iniciarPagina, brl, num, dBR, dISO, esc, pill, avisar, normalizar, painelLateral } from '/JS/financeiro/comum.js'

const UFS = 'AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' ')

let transportadoras = []
let selecionada = null
let detalhe = { tabelas: [], taxas: [] }
let busca = ''
let mostrarInativas = false

const lista = (v) => (Array.isArray(v) ? v : [])
const n = (v, d = 2) => (v == null || v === '' ? '' : num(v, d))

async function carregar() {
  transportadoras = lista(await api.fretes.transportadoras())
  const doHash = /^#t(\d+)$/.exec(location.hash)
  if (doHash && !selecionada) selecionada = Number(doHash[1])
  renderLista()
  if (selecionada) await carregarDetalhe()
}

function renderLista() {
  const b = normalizar(busca)
  const itens = transportadoras.filter(
    (t) => (mostrarInativas || t.ativo) && (!b || normalizar(`${t.nome} ${t.cnpj || ''}`).includes(b))
  )
  const inativas = transportadoras.filter((t) => !t.ativo).length
  $('tb-lista').innerHTML = `
    <div class="fin-barra">
      <input class="form-control form-control-sm busca" id="tb-busca" placeholder="Buscar transportadora ou CNPJ" value="${esc(busca)}">
      ${inativas ? `<button class="fin-chip ${mostrarInativas ? 'ativo' : ''}" id="tb-inativas">Inativas (${inativas})</button>` : ''}
      <button class="btn btn-pietrobon btn-sm ms-auto" id="tb-nova">+ Nova transportadora</button>
    </div>
    <div class="fin-cartao"><div class="table-responsive"><table class="fin-tabela">
      <thead><tr><th>Transportadora</th><th class="oculta-celular">CNPJ</th><th class="num">CT-es</th><th class="num">Linhas de tabela</th><th class="num">Taxas aceitas</th><th>Situação</th></tr></thead>
      <tbody>${
        itens.length
          ? itens
              .map(
                (t) => `<tr class="clicavel ${t.id === selecionada ? 'table-active' : ''}" data-id="${t.id}">
          <td class="texto-forte">${esc(t.nome)}</td>
          <td class="oculta-celular">${esc(formatarCnpj(t.cnpj))}</td>
          <td class="num">${Number(t.qtd_ctes) || 0}</td>
          <td class="num">${Number(t.qtd_tabelas) ? t.qtd_tabelas : pill('Sem tabela', 'alerta')}</td>
          <td class="num">${Number(t.qtd_taxas) || 0}</td>
          <td>${!t.ativo ? pill('Inativa', 'neutro') : Number(t.divergencias) ? pill(`${t.divergencias} divergência(s)`, 'vencida') : pill('Ativa', 'quitada')}</td></tr>`
              )
              .join('')
          : '<tr><td colspan="6"><div class="fin-vazio">Nenhuma transportadora. Elas são criadas sozinhas quando chega o primeiro CT-e, ou cadastre agora.</div></td></tr>'
      }</tbody></table></div></div>`
  $('tb-busca').addEventListener('input', (e) => {
    busca = e.target.value
    const pos = e.target.selectionStart
    renderLista()
    $('tb-busca').focus()
    $('tb-busca').setSelectionRange(pos, pos)
  })
  if ($('tb-inativas'))
    $('tb-inativas').addEventListener('click', () => {
      mostrarInativas = !mostrarInativas
      renderLista()
    })
  $('tb-nova').addEventListener('click', () => formTransportadora(null))
  document.querySelectorAll('#tb-lista tr[data-id]').forEach((tr) =>
    tr.addEventListener('click', async () => {
      selecionada = Number(tr.dataset.id)
      history.replaceState(null, '', '#t' + selecionada)
      renderLista()
      await carregarDetalhe()
      $('tb-detalhe').scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  )
}

function formatarCnpj(c) {
  const d = String(c || '').replace(/\D/g, '')
  if (d.length !== 14) return c || '—'
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
}

async function carregarDetalhe() {
  const t = transportadoras.find((x) => x.id === selecionada)
  if (!t) {
    $('tb-detalhe').innerHTML = ''
    return
  }
  const r = await api.fretes.tabelasDa(t.id)
  detalhe = { tabelas: lista(r?.tabelas), taxas: lista(r?.taxas) }
  const rota = (x) =>
    `${x.cidade_origem ? esc(x.cidade_origem) + '/' : ''}${esc(x.uf_origem || 'qualquer')} → ${x.cidade_destino ? esc(x.cidade_destino) + '/' : ''}${esc(x.uf_destino || 'qualquer')}`
  const faixa = (x) =>
    x.peso_min == null && x.peso_max == null ? 'qualquer' : `${n(x.peso_min ?? 0, 0)} a ${x.peso_max == null ? '∞' : n(x.peso_max, 0)} kg`
  $('tb-detalhe').innerHTML = `
    <div class="fin-cartao">
      <div class="fin-cartao-cab"><h2>${esc(t.nome)}</h2>
        <div class="d-flex gap-2"><button class="btn-icone" id="tb-editar">Editar dados</button></div></div>
      <div class="fin-cartao-corpo p-3">
        <div class="texto-sub">CNPJ ${esc(formatarCnpj(t.cnpj))}${t.email ? ` · ${esc(t.email)}` : ''}${t.obs ? ` · ${esc(t.obs)}` : ''}</div>
      </div>
    </div>

    <div class="fin-cartao">
      <div class="fin-cartao-cab"><h2>Tabela de frete</h2><button class="btn btn-pietrobon btn-sm" id="tb-nova-linha">+ Linha de tabela</button></div>
      <div class="table-responsive"><table class="fin-tabela fr-tabela-linhas">
        <thead><tr><th>Descrição</th><th>Rota</th><th>Faixa de peso</th><th class="num">R$/kg</th><th class="num">Mínimo</th><th class="num">Ad valorem</th><th class="num">GRIS</th><th class="num">Pedágio/100kg</th><th class="num">Despacho</th><th>ICMS</th><th>Vigência</th></tr></thead>
        <tbody>${
          detalhe.tabelas.length
            ? detalhe.tabelas
                .map(
                  (x) => `<tr class="clicavel ${x.ativo ? '' : 'text-muted'}" data-tabela="${x.id}">
            <td class="texto-forte">${esc(x.descricao || '—')}${x.ativo ? '' : ' ' + pill('Inativa', 'neutro')}</td>
            <td>${rota(x)}</td>
            <td>${faixa(x)}</td>
            <td class="num">${n(x.valor_kg, 4)}${Number(x.valor_fixo) ? `<div class="texto-sub">+ ${brl(x.valor_fixo)}</div>` : ''}</td>
            <td class="num">${brl(x.frete_minimo)}</td>
            <td class="num">${n(x.ad_valorem_pct, 3)}%</td>
            <td class="num">${n(x.gris_pct, 3)}%${Number(x.gris_minimo) ? `<div class="texto-sub">mín. ${brl(x.gris_minimo)}</div>` : ''}</td>
            <td class="num">${brl(x.pedagio_100kg)}</td>
            <td class="num">${brl(x.taxa_despacho)}</td>
            <td>${x.icms_incluso ? 'Incluso' : 'Por dentro'}</td>
            <td>${x.vigencia_inicio || x.vigencia_fim ? `${dBR(x.vigencia_inicio)} a ${dBR(x.vigencia_fim)}` : 'Sempre'}</td></tr>`
                )
                .join('')
            : '<tr><td colspan="11"><div class="fin-vazio">Sem tabela cadastrada: os CT-es desta transportadora não são conferidos contra preço combinado. Cadastre ao menos uma linha (ela pode valer para qualquer rota).</div></td></tr>'
        }</tbody></table></div>
    </div>

    <div class="fin-cartao">
      <div class="fin-cartao-cab"><h2>Taxas extras aceitas</h2></div>
      <div class="fin-cartao-corpo p-3">
        <p class="texto-sub">Qualquer componente do CT-e que não seja frete peso, ad valorem, GRIS, pedágio, despacho ou imposto vira alerta, a não ser que esteja nesta lista. Exemplos: TDE, Agendamento, TRT, Descarga. Para agentes de carga internacional (numerário), cadastre cada taxa da fatura: Frete marítimo (sem limite), THC, Handling, Liberação de BL etc. Use a moeda USD quando o máximo combinado for em dólar.</p>
        <table class="fr-mini mb-3"><thead><tr><th>Taxa</th><th class="num">Valor máximo</th><th>Obs.</th><th></th></tr></thead><tbody>
          ${detalhe.taxas.length ? detalhe.taxas.map((x) => `<tr><td class="texto-forte">${esc(x.nome)}</td><td class="num">${x.valor_maximo == null ? 'sem limite' : x.moeda && x.moeda !== 'BRL' ? `${esc(x.moeda)} ${n(x.valor_maximo)}` : brl(x.valor_maximo)}</td><td>${esc(x.obs || '')}</td><td class="text-end"><button class="btn btn-link btn-sm text-danger p-0" data-excluir-taxa="${x.id}">Remover</button></td></tr>`).join('') : '<tr><td colspan="4" class="texto-sub">Nenhuma taxa extra aceita.</td></tr>'}
        </tbody></table>
        <div class="row g-2 align-items-end">
          <div class="col-md-4"><label class="form-label small">Nome da taxa (como aparece no CT-e ou na fatura)</label><input id="tx-nome" class="form-control form-control-sm" placeholder="TDE, THC, Handling..."></div>
          <div class="col-md-2"><label class="form-label small">Valor máximo (opcional)</label><input id="tx-max" class="form-control form-control-sm" inputmode="decimal"></div>
          <div class="col-md-1"><label class="form-label small">Moeda</label><select id="tx-moeda" class="form-select form-select-sm"><option>BRL</option><option>USD</option><option>EUR</option></select></div>
          <div class="col-md-3"><label class="form-label small">Observação</label><input id="tx-obs" class="form-control form-control-sm"></div>
          <div class="col-md-2"><button class="btn btn-outline-secondary btn-sm w-100" id="tx-add">Adicionar</button></div>
        </div>
      </div>
    </div>`
  $('tb-editar').addEventListener('click', () => formTransportadora(t))
  $('tb-nova-linha').addEventListener('click', () => formTabela(null))
  document.querySelectorAll('[data-tabela]').forEach((tr) =>
    tr.addEventListener('click', () => formTabela(detalhe.tabelas.find((x) => x.id === Number(tr.dataset.tabela))))
  )
  document.querySelectorAll('[data-excluir-taxa]').forEach((b) =>
    b.addEventListener('click', async () => {
      const r = await api.fretes.excluirTaxa(b.dataset.excluirTaxa)
      if (r?.erro) return avisar(r.erro, 'error')
      carregar()
    })
  )
  $('tx-add').addEventListener('click', async () => {
    const nome = $('tx-nome').value.trim()
    if (!nome) return avisar('Informe o nome da taxa.', 'warning')
    const r = await api.fretes.criarTaxa({
      transportadora_id: t.id,
      nome,
      valor_maximo: $('tx-max').value,
      moeda: $('tx-moeda').value,
      obs: $('tx-obs').value
    })
    if (r?.erro) return avisar(r.erro, 'error')
    avisar('Taxa adicionada. Os CT-es foram conferidos de novo.')
    carregar()
  })
}

function formTransportadora(t) {
  const p = painelLateral('painel-transp', t ? t.nome : 'Nova transportadora')
  p.corpo.innerHTML = `
    <div class="row g-2">
      <div class="col-12"><label class="form-label">Nome</label><input id="t-nome" class="form-control form-control-sm" value="${esc(t?.nome || '')}"></div>
      <div class="col-6"><label class="form-label">CNPJ</label><input id="t-cnpj" class="form-control form-control-sm" value="${esc(t?.cnpj || '')}"></div>
      <div class="col-6"><label class="form-label">E-mails da transportadora</label><input id="t-email" class="form-control form-control-sm" value="${esc(t?.email || '')}"></div>
      <div class="col-12"><label class="form-label">Observações</label><input id="t-obs" class="form-control form-control-sm" value="${esc(t?.obs || '')}"></div>
    </div>
    <div class="texto-sub mt-2">Filiais com o mesmo CNPJ raiz (8 primeiros números) contam como a mesma transportadora. Nos e-mails, pode separar vários por vírgula: anexos vindos desses endereços (ou do mesmo domínio) são sempre lidos pela caixa de e-mail.</div>
    <div class="d-flex gap-2 mt-4">
      <button class="btn btn-ok-grande" id="t-salvar">${t ? 'Salvar' : 'Cadastrar'}</button>
      ${t ? `<button class="btn btn-outline-secondary" id="t-ativo">${t.ativo ? 'Desativar' : 'Reativar'}</button>` : ''}
    </div>`
  $('t-salvar').addEventListener('click', async () => {
    const dados = { nome: $('t-nome').value, cnpj: $('t-cnpj').value, email: $('t-email').value, obs: $('t-obs').value }
    const r = t ? await api.fretes.editarTransportadora(t.id, dados) : await api.fretes.criarTransportadora(dados)
    if (r?.erro) return avisar(r.erro, 'error')
    p.fechar()
    if (!t) selecionada = r.id
    avisar('Transportadora salva.')
    carregar()
  })
  if ($('t-ativo'))
    $('t-ativo').addEventListener('click', async () => {
      const r = await api.fretes.editarTransportadora(t.id, { ativo: !t.ativo })
      if (r?.erro) return avisar(r.erro, 'error')
      p.fechar()
      carregar()
    })
  p.abrir()
}

function campo(id, rotulo, valor, extra = '', col = 'col-6') {
  return `<div class="${col}"><label class="form-label">${rotulo}</label><input id="${id}" class="form-control form-control-sm" value="${esc(valor ?? '')}" ${extra}></div>`
}

function seletorUf(id, valor) {
  return `<select id="${id}" class="form-select form-select-sm"><option value="">Qualquer</option>${UFS.map((u) => `<option ${valor === u ? 'selected' : ''}>${u}</option>`).join('')}</select>`
}

function formTabela(x) {
  const t = transportadoras.find((y) => y.id === selecionada)
  const p = painelLateral('painel-tabela', x ? `Linha de tabela · ${t?.nome || ''}` : `Nova linha · ${t?.nome || ''}`)
  const dec = 'inputmode="decimal"'
  p.corpo.innerHTML = `
    <div class="row g-2">
      ${campo('l-descricao', 'Descrição', x?.descricao, 'placeholder="Ex.: Curitiba → SP capital"', 'col-12')}
      <div class="col-12 fr-secao mt-2">Onde vale (deixe em branco para valer em qualquer lugar)</div>
      <div class="col-3"><label class="form-label">UF origem</label>${seletorUf('l-uf-origem', x?.uf_origem || '')}</div>
      ${campo('l-cidade-origem', 'Cidade origem', x?.cidade_origem, '', 'col-9')}
      <div class="col-3"><label class="form-label">UF destino</label>${seletorUf('l-uf-destino', x?.uf_destino || '')}</div>
      ${campo('l-cidade-destino', 'Cidade destino', x?.cidade_destino, '', 'col-9')}
      ${campo('l-peso-min', 'Peso de (kg)', n(x?.peso_min, 0), dec)}
      ${campo('l-peso-max', 'Peso até (kg)', n(x?.peso_max, 0), dec)}
      <div class="col-12 fr-secao mt-2">Preço combinado</div>
      ${campo('l-valor-kg', 'R$ por kg', n(x?.valor_kg, 4), dec)}
      ${campo('l-valor-fixo', 'Valor fixo por CT-e (R$)', n(x?.valor_fixo), dec)}
      ${campo('l-minimo', 'Frete mínimo (R$)', n(x?.frete_minimo), dec)}
      ${campo('l-advalorem', 'Ad valorem (% da mercadoria)', n(x?.ad_valorem_pct, 3), dec)}
      ${campo('l-gris', 'GRIS (% da mercadoria)', n(x?.gris_pct, 3), dec)}
      ${campo('l-gris-min', 'GRIS mínimo (R$)', n(x?.gris_minimo), dec)}
      ${campo('l-pedagio', 'Pedágio por fração de 100 kg (R$)', n(x?.pedagio_100kg), dec)}
      ${campo('l-despacho', 'Taxa de despacho/CT-e (R$)', n(x?.taxa_despacho), dec)}
      <div class="col-6"><label class="form-label">ICMS</label><select id="l-icms" class="form-select form-select-sm">
        <option value="0" ${x && x.icms_incluso ? '' : 'selected'}>Somar ICMS por dentro</option>
        <option value="1" ${x && x.icms_incluso ? 'selected' : ''}>Preços já incluem ICMS</option></select></div>
      ${campo('l-tolerancia', 'Tolerância (%)', x ? n(x.tolerancia_pct) : '2', dec)}
      ${campo('l-vig-ini', 'Vigência a partir de', dISO(x?.vigencia_inicio), 'type="date"')}
      ${campo('l-vig-fim', 'Vigência até', dISO(x?.vigencia_fim), 'type="date"')}
      ${campo('l-obs', 'Observações', x?.obs, '', 'col-12')}
    </div>
    <div class="texto-sub mt-2">Conta usada: maior entre (peso cobrado × R$/kg + valor fixo) e o mínimo, + ad valorem + GRIS + pedágio + despacho; depois o ICMS, se for por dentro. O valor do CT-e pode passar disso até a tolerância sem gerar alerta.</div>
    <div class="d-flex flex-wrap gap-2 mt-4">
      <button class="btn btn-ok-grande" id="l-salvar">${x ? 'Salvar e conferir de novo' : 'Cadastrar e conferir'}</button>
      ${x ? `<button class="btn btn-outline-secondary" id="l-ativo">${x.ativo ? 'Desativar' : 'Reativar'}</button><button class="btn btn-outline-danger ms-auto" id="l-excluir">Excluir</button>` : ''}
    </div>`
  const coletar = () => ({
    transportadora_id: selecionada,
    descricao: $('l-descricao').value,
    uf_origem: $('l-uf-origem').value,
    cidade_origem: $('l-cidade-origem').value,
    uf_destino: $('l-uf-destino').value,
    cidade_destino: $('l-cidade-destino').value,
    peso_min: $('l-peso-min').value,
    peso_max: $('l-peso-max').value,
    valor_kg: $('l-valor-kg').value,
    valor_fixo: $('l-valor-fixo').value,
    frete_minimo: $('l-minimo').value,
    ad_valorem_pct: $('l-advalorem').value,
    gris_pct: $('l-gris').value,
    gris_minimo: $('l-gris-min').value,
    pedagio_100kg: $('l-pedagio').value,
    taxa_despacho: $('l-despacho').value,
    icms_incluso: $('l-icms').value === '1',
    tolerancia_pct: $('l-tolerancia').value,
    vigencia_inicio: $('l-vig-ini').value,
    vigencia_fim: $('l-vig-fim').value,
    obs: $('l-obs').value,
    ativo: x ? x.ativo : 1
  })
  $('l-salvar').addEventListener('click', async () => {
    const d = coletar()
    const r = x ? await api.fretes.editarTabela(x.id, d) : await api.fretes.criarTabela(d)
    if (r?.erro) return avisar(r.erro, 'error')
    p.fechar()
    avisar('Tabela salva. Os CT-es foram conferidos de novo.')
    carregar()
  })
  if (x) {
    $('l-ativo').addEventListener('click', async () => {
      const r = await api.fretes.editarTabela(x.id, { ativo: !x.ativo })
      if (r?.erro) return avisar(r.erro, 'error')
      p.fechar()
      carregar()
    })
    $('l-excluir').addEventListener('click', async () => {
      if (!confirm('Excluir esta linha da tabela?')) return
      const r = await api.fretes.excluirTabela(x.id)
      if (r?.erro) return avisar(r.erro, 'error')
      p.fechar()
      carregar()
    })
  }
  p.abrir()
}

function iniciar() {
  if (!iniciarPagina()) return
  $('conteudo-tabelas').innerHTML = '<div id="tb-lista"></div><div id="tb-detalhe"></div>'
  carregar()
}

iniciar()
