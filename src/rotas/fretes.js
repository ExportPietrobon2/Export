const express = require('express')
const { autenticar } = require('../middlewares/autenticacao')
const { banco } = require('../config/banco')
const { processarArquivo, gravarFatura, gravarBoleto, numeroOuNulo, dataOuNulo, limparOutras } = require('../servicos/fretes/importacao')
const { auditarTudo, detalharCte } = require('../servicos/fretes/auditoria')
const { lerBoleto, formatarLinha } = require('../servicos/fretes/boleto')
const { lerConfig } = require('../servicos/fretes/estrutura')
const { configuracaoEmail } = require('../servicos/fretes/caixa-email')
const { leituraComIa } = require('../servicos/fretes/leitura-pdf')
const { cicloFretes } = require('../rotinas/fretes')
const { raizCnpj } = require('../servicos/fretes/regras')

const rotas = express.Router()
const auth = autenticar()

const vazio = (v) => {
  const s = v == null ? '' : String(v).trim()
  return s === '' ? null : s
}
const digitos = (v) => String(v || '').replace(/\D/g, '') || null
const json = (v, p) => {
  if (v == null) return p
  if (typeof v !== 'string') return v
  try {
    return JSON.parse(v)
  } catch (_) {
    return p
  }
}
const embrulhar = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)

rotas.get(
  '/api/fretes/resumo',
  auth,
  embrulhar(async (req, res) => {
    const [[div]] = await banco.query(`SELECT
      SUM(status = 'aberta' AND gravidade <> 'info') AS abertas,
      SUM(status = 'aberta' AND gravidade = 'alta') AS altas,
      SUM(status = 'aberta' AND gravidade = 'info') AS avisos,
      SUM(status = 'contestada') AS contestadas,
      COALESCE(SUM(CASE WHEN status IN ('aberta','contestada') AND gravidade <> 'info' AND diferenca > 0 THEN diferenca END), 0) AS valor_em_aberto,
      COALESCE(SUM(CASE WHEN status = 'contestada' AND diferenca > 0 THEN diferenca END), 0) AS valor_contestado
      FROM frete_divergencias`)
    const [[ctes]] = await banco.query(`SELECT COUNT(*) AS qtd, COALESCE(SUM(valor_total), 0) AS valor
      FROM frete_ctes WHERE cancelado = 0 AND emissao >= DATE_FORMAT(CURDATE(), '%Y-%m-01')`)
    const [[faturas]] = await banco.query(`SELECT COUNT(*) AS qtd, COALESCE(SUM(valor), 0) AS valor
      FROM frete_faturas WHERE situacao = 'a_conferir'`)
    res.json({
      divergencias: div,
      ctes_mes: ctes,
      faturas_a_conferir: faturas
    })
  })
)

rotas.get(
  '/api/fretes/divergencias',
  auth,
  embrulhar(async (req, res) => {
    const status = req.query.status || 'pendentes'
    const vals = []
    let filtro = '1=1'
    if (status === 'pendentes') filtro = "d.status IN ('aberta','contestada')"
    else if (status !== 'todas') {
      filtro = 'd.status = ?'
      vals.push(status)
    }
    const [rows] = await banco.query(
      `SELECT d.*, t.nome AS transportadora FROM frete_divergencias d
       LEFT JOIN frete_transportadoras t ON t.id = d.transportadora_id
       WHERE ${filtro}
       ORDER BY FIELD(d.status, 'aberta', 'contestada', 'aceita', 'resolvida'), FIELD(d.gravidade, 'alta', 'media', 'info'), d.criado_em DESC
       LIMIT 1000`,
      vals
    )
    res.json(rows)
  })
)

rotas.patch(
  '/api/fretes/divergencias/:id',
  auth,
  embrulhar(async (req, res) => {
    const sets = []
    const vals = []
    if ('status' in req.body) {
      if (!['aberta', 'contestada', 'aceita'].includes(req.body.status)) {
        return res.status(400).json({ erro: 'Situação inválida.' })
      }
      sets.push('status = ?')
      vals.push(req.body.status)
    }
    if ('observacao' in req.body) {
      sets.push('observacao = ?')
      vals.push(vazio(req.body.observacao))
    }
    if (!sets.length) return res.json({ ok: true })
    vals.push(req.params.id)
    await banco.query(`UPDATE frete_divergencias SET ${sets.join(', ')} WHERE id = ?`, vals)
    res.json({ ok: true })
  })
)

rotas.post(
  '/api/fretes/arquivos',
  auth,
  embrulhar(async (req, res) => {
    const { nome, conteudo } = req.body || {}
    if (!conteudo) return res.status(400).json({ erro: 'Arquivo não recebido.' })
    let r
    try {
      r = await processarArquivo({ nome, buffer: Buffer.from(String(conteudo), 'base64'), origem: 'upload' })
    } catch (e) {
      return res.status(400).json({ erro: e.message })
    }
    if (req.query.auditar !== '0') await auditarTudo()
    res.json(r)
  })
)

rotas.post(
  '/api/fretes/reauditar',
  auth,
  embrulhar(async (req, res) => {
    res.json(await auditarTudo())
  })
)

rotas.get(
  '/api/fretes/ctes',
  auth,
  embrulhar(async (req, res) => {
    const condicoes = ['1=1']
    const vals = []
    if (req.query.de) {
      condicoes.push('c.emissao >= ?')
      vals.push(req.query.de)
    }
    if (req.query.ate) {
      condicoes.push('c.emissao <= ?')
      vals.push(req.query.ate)
    }
    if (req.query.transportadora) {
      condicoes.push('c.transportadora_id = ?')
      vals.push(req.query.transportadora)
    }
    const [rows] = await banco.query(
      `SELECT c.id, c.chave, c.numero, c.serie, c.tipo, c.emissao, c.transportadora_id, t.nome AS transportadora,
        c.municipio_inicio, c.uf_inicio, c.municipio_fim, c.uf_fim, c.peso_real, c.peso_taxado, c.valor_carga,
        c.valor_total, c.cancelado, c.origem,
        (SELECT COUNT(*) FROM frete_divergencias d WHERE d.documento = 'cte' AND d.documento_id = c.id AND d.status IN ('aberta','contestada') AND d.gravidade <> 'info') AS divergencias,
        (SELECT GROUP_CONCAT(f.numero SEPARATOR ', ') FROM frete_fatura_itens i JOIN frete_faturas f ON f.id = i.fatura_id WHERE i.cte_id = c.id) AS faturas
       FROM frete_ctes c LEFT JOIN frete_transportadoras t ON t.id = c.transportadora_id
       WHERE ${condicoes.join(' AND ')}
       ORDER BY c.emissao DESC, c.id DESC LIMIT 1500`,
      vals
    )
    res.json(rows)
  })
)

rotas.get(
  '/api/fretes/ctes/:id',
  auth,
  embrulhar(async (req, res) => {
    const d = await detalharCte(req.params.id)
    if (!d) return res.status(404).json({ erro: 'CT-e não encontrado.' })
    res.json(d)
  })
)

rotas.delete(
  '/api/fretes/ctes/:id',
  auth,
  embrulhar(async (req, res) => {
    await banco.query('UPDATE frete_fatura_itens SET cte_id = NULL WHERE cte_id = ?', [req.params.id])
    await banco.query('DELETE FROM frete_ctes WHERE id = ?', [req.params.id])
    await auditarTudo()
    res.json({ ok: true })
  })
)

rotas.get(
  '/api/fretes/faturas',
  auth,
  embrulhar(async (req, res) => {
    const [rows] = await banco.query(
      `SELECT f.id, f.numero, f.emissao, f.vencimento, f.valor, f.moeda, f.situacao, f.origem, f.transportadora_id,
        t.nome AS transportadora, f.anexo_id,
        (SELECT COUNT(*) FROM frete_fatura_itens i WHERE i.fatura_id = f.id) AS qtd_ctes,
        (SELECT COUNT(*) FROM frete_fatura_itens i WHERE i.fatura_id = f.id AND i.cte_id IS NOT NULL) AS qtd_ctes_achados,
        (SELECT COUNT(*) FROM frete_boletos b WHERE b.fatura_id = f.id) AS qtd_boletos,
        (SELECT COUNT(*) FROM frete_divergencias d WHERE d.status IN ('aberta','contestada') AND d.gravidade <> 'info' AND (
            (d.documento = 'fatura' AND d.documento_id = f.id) OR
            (d.documento = 'boleto' AND d.documento_id IN (SELECT b.id FROM frete_boletos b WHERE b.fatura_id = f.id)) OR
            (d.documento = 'cte' AND d.documento_id IN (SELECT i.cte_id FROM frete_fatura_itens i WHERE i.fatura_id = f.id))
        )) AS divergencias
       FROM frete_faturas f LEFT JOIN frete_transportadoras t ON t.id = f.transportadora_id
       ORDER BY COALESCE(f.vencimento, f.emissao) DESC, f.id DESC LIMIT 1000`
    )
    res.json(rows)
  })
)

rotas.get(
  '/api/fretes/faturas/:id',
  auth,
  embrulhar(async (req, res) => {
    const [[f]] = await banco.query(
      `SELECT f.*, t.nome AS transportadora FROM frete_faturas f
       LEFT JOIN frete_transportadoras t ON t.id = f.transportadora_id WHERE f.id = ?`,
      [req.params.id]
    )
    if (!f) return res.status(404).json({ erro: 'Fatura não encontrada.' })
    f.outras_cobrancas = json(f.outras_cobrancas, [])
    const [itens] = await banco.query(
      `SELECT i.*, c.numero AS cte_numero, c.emissao AS cte_emissao, c.valor_total AS cte_valor, c.valor_receber AS cte_valor_receber,
        c.cancelado AS cte_cancelado, c.municipio_fim, c.uf_fim
       FROM frete_fatura_itens i LEFT JOIN frete_ctes c ON c.id = i.cte_id WHERE i.fatura_id = ? ORDER BY i.id`,
      [f.id]
    )
    const [boletos] = await banco.query('SELECT * FROM frete_boletos WHERE fatura_id = ?', [f.id])
    boletos.forEach((b) => (b.linha_formatada = formatarLinha(b.linha)))
    const [divergencias] = await banco.query(
      `SELECT * FROM frete_divergencias WHERE (
        (documento = 'fatura' AND documento_id = ?) OR
        (documento = 'boleto' AND documento_id IN (SELECT id FROM frete_boletos WHERE fatura_id = ?)) OR
        (documento = 'cte' AND documento_id IN (SELECT cte_id FROM frete_fatura_itens WHERE fatura_id = ? AND cte_id IS NOT NULL))
       ) ORDER BY status = 'resolvida', FIELD(gravidade, 'alta', 'media', 'info')`,
      [f.id, f.id, f.id]
    )
    res.json({ fatura: f, itens, boletos, divergencias })
  })
)

function dadosFaturaDoCorpo(body) {
  const ctes = String(body.ctes_texto || '')
    .split(/[\n;]+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const partes = l.split(/\s*[|\t]\s*|\s{2,}|\s*=\s*/)
      const ref = partes[0].replace(/\D/g, '')
      return ref.length === 44 ? { chave: ref, valor: partes[1] } : { numero: ref, valor: partes[1] }
    })
    .filter((c) => c.chave || c.numero)
  return {
    numero: vazio(body.numero),
    transportadora_id: body.transportadora_id ? Number(body.transportadora_id) : null,
    emitente_nome: vazio(body.emitente_nome),
    emitente_cnpj: digitos(body.emitente_cnpj),
    data_emissao: dataOuNulo(body.emissao),
    data_vencimento: dataOuNulo(body.vencimento),
    valor_total: numeroOuNulo(body.valor) || 0,
    moeda: vazio(body.moeda) || 'BRL',
    ctes,
    outras_cobrancas: Array.isArray(body.outras_cobrancas) ? body.outras_cobrancas : []
  }
}

rotas.post(
  '/api/fretes/faturas',
  auth,
  embrulhar(async (req, res) => {
    const d = dadosFaturaDoCorpo(req.body)
    if (!d.numero) return res.status(400).json({ erro: 'Informe o número da fatura.' })
    if (!d.transportadora_id && !d.emitente_nome && !d.emitente_cnpj) {
      return res.status(400).json({ erro: 'Escolha a transportadora.' })
    }
    const r = await gravarFatura(d, 'manual', null)
    await auditarTudo()
    res.json({ ok: true, id: r.id })
  })
)

rotas.patch(
  '/api/fretes/faturas/:id',
  auth,
  embrulhar(async (req, res) => {
    const [[f]] = await banco.query('SELECT * FROM frete_faturas WHERE id = ?', [req.params.id])
    if (!f) return res.status(404).json({ erro: 'Fatura não encontrada.' })
    const sets = []
    const vals = []
    const mapa = {
      numero: (v) => vazio(v),
      vencimento: (v) => dataOuNulo(v),
      emissao: (v) => dataOuNulo(v),
      valor: (v) => numeroOuNulo(v) || 0,
      situacao: (v) => (['a_conferir', 'conferida', 'contestada', 'paga', 'cancelada'].includes(v) ? v : f.situacao),
      obs: (v) => vazio(v),
      transportadora_id: (v) => (v ? Number(v) : null)
    }
    for (const [k, conv] of Object.entries(mapa)) {
      if (k in req.body) {
        sets.push(`${k} = ?`)
        vals.push(conv(req.body[k]))
      }
    }
    if ('outras_cobrancas' in req.body) {
      const anteriores = json(f.outras_cobrancas, [])
      const novas = limparOutras(
        (req.body.outras_cobrancas || []).map((o) => {
          const antiga = anteriores.find((a) => String(a.descricao).trim() === String(o.descricao || '').trim())
          const valor = numeroOuNulo(o.valor) || 0
          if (antiga && antiga.moeda && Math.abs(Number(antiga.valor) - valor) < 0.01) return { ...antiga, valor }
          return { descricao: o.descricao, valor }
        })
      ).filter((o) => o.descricao)
      sets.push('outras_cobrancas = ?')
      vals.push(JSON.stringify(novas))
    }
    if (sets.length) {
      vals.push(f.id)
      await banco.query(`UPDATE frete_faturas SET ${sets.join(', ')} WHERE id = ?`, vals)
    }
    if ('ctes_texto' in req.body) {
      const d = dadosFaturaDoCorpo(req.body)
      await banco.query('DELETE FROM frete_fatura_itens WHERE fatura_id = ?', [f.id])
      for (const c of d.ctes) {
        await banco.query('INSERT INTO frete_fatura_itens SET ?', [
          {
            fatura_id: f.id,
            numero_cte: c.numero ? String(Number(c.numero)) : null,
            chave_cte: c.chave || null,
            valor_informado: numeroOuNulo(c.valor)
          }
        ])
      }
    }
    await auditarTudo()
    res.json({ ok: true })
  })
)

rotas.delete(
  '/api/fretes/faturas/:id',
  auth,
  embrulhar(async (req, res) => {
    const [[f]] = await banco.query('SELECT id, anexo_id, transportadora_id FROM frete_faturas WHERE id = ?', [req.params.id])
    if (f && req.query.nao_frete === '1') {
      if (f.anexo_id) {
        await banco.query('DELETE FROM frete_boletos WHERE fatura_id = ? AND anexo_id = ?', [f.id, f.anexo_id])
      }
      await banco.query('DELETE FROM frete_fatura_itens WHERE fatura_id = ?', [f.id])
      await banco.query('UPDATE frete_boletos SET fatura_id = NULL, vinculo_manual = 0 WHERE fatura_id = ?', [f.id])
      await banco.query('DELETE FROM frete_faturas WHERE id = ?', [f.id])
      if (f.transportadora_id) {
        const [[uso]] = await banco.query(
          `SELECT
            (SELECT COUNT(*) FROM frete_ctes WHERE transportadora_id = ?) +
            (SELECT COUNT(*) FROM frete_faturas WHERE transportadora_id = ?) +
            (SELECT COUNT(*) FROM frete_boletos WHERE transportadora_id = ?) +
            (SELECT COUNT(*) FROM frete_tabelas WHERE transportadora_id = ?) +
            (SELECT COUNT(*) FROM frete_taxas_permitidas WHERE transportadora_id = ?) AS total`,
          Array(5).fill(f.transportadora_id)
        )
        if (!Number(uso.total)) await banco.query('DELETE FROM frete_transportadoras WHERE id = ?', [f.transportadora_id])
      }
      await auditarTudo()
      return res.json({ ok: true })
    }
    await banco.query('DELETE FROM frete_fatura_itens WHERE fatura_id = ?', [req.params.id])
    await banco.query('UPDATE frete_boletos SET fatura_id = NULL, vinculo_manual = 0 WHERE fatura_id = ?', [req.params.id])
    await banco.query('DELETE FROM frete_faturas WHERE id = ?', [req.params.id])
    await auditarTudo()
    res.json({ ok: true })
  })
)

rotas.get(
  '/api/fretes/boletos',
  auth,
  embrulhar(async (req, res) => {
    const [rows] = await banco.query(
      `SELECT b.*, t.nome AS transportadora, f.numero AS fatura_numero, f.valor AS fatura_valor,
        (SELECT COUNT(*) FROM frete_divergencias d WHERE d.documento = 'boleto' AND d.documento_id = b.id AND d.status IN ('aberta','contestada') AND d.gravidade <> 'info') AS divergencias
       FROM frete_boletos b
       LEFT JOIN frete_transportadoras t ON t.id = b.transportadora_id
       LEFT JOIN frete_faturas f ON f.id = b.fatura_id
       ORDER BY b.vencimento DESC, b.id DESC LIMIT 1000`
    )
    rows.forEach((b) => (b.linha_formatada = formatarLinha(b.linha)))
    res.json(rows)
  })
)

rotas.post(
  '/api/fretes/boletos/ler',
  auth,
  embrulhar(async (req, res) => {
    res.json(lerBoleto(req.body.linha))
  })
)

rotas.post(
  '/api/fretes/boletos',
  auth,
  embrulhar(async (req, res) => {
    const b = lerBoleto(req.body.linha)
    if (!b.linha || b.linha.length < 44 || b.tipo === 'arrecadacao') {
      return res.status(400).json({ erro: b.erro || 'Linha digitável inválida.' })
    }
    const r = await gravarBoleto(
      {
        linha_digitavel: b.linha,
        transportadora_id: req.body.transportadora_id ? Number(req.body.transportadora_id) : null,
        beneficiario_nome: vazio(req.body.beneficiario_nome),
        beneficiario_cnpj: digitos(req.body.beneficiario_cnpj),
        vinculo_manual: !!req.body.fatura_id
      },
      'manual',
      null,
      req.body.fatura_id ? Number(req.body.fatura_id) : null
    )
    await auditarTudo()
    res.json({ ok: true, id: r.id })
  })
)

rotas.patch(
  '/api/fretes/boletos/:id',
  auth,
  embrulhar(async (req, res) => {
    if ('fatura_id' in req.body) {
      const fid = req.body.fatura_id ? Number(req.body.fatura_id) : null
      await banco.query('UPDATE frete_boletos SET fatura_id = ?, vinculo_manual = ? WHERE id = ?', [fid, fid ? 1 : 0, req.params.id])
    }
    await auditarTudo()
    res.json({ ok: true })
  })
)

rotas.delete(
  '/api/fretes/boletos/:id',
  auth,
  embrulhar(async (req, res) => {
    await banco.query('DELETE FROM frete_boletos WHERE id = ?', [req.params.id])
    await auditarTudo()
    res.json({ ok: true })
  })
)

rotas.get(
  '/api/fretes/anexos/:id',
  auth,
  embrulhar(async (req, res) => {
    const [[a]] = await banco.query('SELECT nome, tipo_mime, conteudo FROM frete_anexos WHERE id = ?', [req.params.id])
    if (!a || !a.conteudo) return res.status(404).json({ erro: 'Arquivo não encontrado.' })
    res.setHeader('Content-Type', a.tipo_mime || 'application/octet-stream')
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(a.nome || 'arquivo')}"`)
    res.send(a.conteudo)
  })
)

rotas.get(
  '/api/fretes/anexos',
  auth,
  embrulhar(async (req, res) => {
    const [rows] = await banco.query(
      'SELECT id, nome, tamanho, origem, remetente, assunto, resultado, criado_em FROM frete_anexos ORDER BY id DESC LIMIT 200'
    )
    rows.forEach((r) => (r.resultado = json(r.resultado, [])))
    res.json(rows)
  })
)

rotas.get(
  '/api/fretes/transportadoras',
  auth,
  embrulhar(async (req, res) => {
    const [rows] = await banco.query(`SELECT t.*,
      (SELECT COUNT(*) FROM frete_ctes c WHERE c.transportadora_id = t.id) AS qtd_ctes,
      (SELECT COUNT(*) FROM frete_tabelas x WHERE x.transportadora_id = t.id AND x.ativo = 1) AS qtd_tabelas,
      (SELECT COUNT(*) FROM frete_taxas_permitidas x WHERE x.transportadora_id = t.id) AS qtd_taxas,
      (SELECT COUNT(*) FROM frete_divergencias d WHERE d.transportadora_id = t.id AND d.status IN ('aberta','contestada') AND d.gravidade <> 'info') AS divergencias
      FROM frete_transportadoras t ORDER BY t.ativo DESC, t.nome`)
    res.json(rows)
  })
)

rotas.post(
  '/api/fretes/transportadoras',
  auth,
  embrulhar(async (req, res) => {
    const nome = vazio(req.body.nome)
    if (!nome) return res.status(400).json({ erro: 'Informe o nome da transportadora.' })
    const cnpj = digitos(req.body.cnpj)
    if (cnpj && cnpj.length !== 14) return res.status(400).json({ erro: 'CNPJ deve ter 14 números.' })
    if (cnpj) {
      const [[ex]] = await banco.query('SELECT nome FROM frete_transportadoras WHERE cnpj_raiz = ?', [raizCnpj(cnpj)])
      if (ex) return res.status(400).json({ erro: `Este CNPJ já está cadastrado como ${ex.nome}.` })
    }
    const [r] = await banco.query('INSERT INTO frete_transportadoras SET ?', [
      { nome, cnpj, cnpj_raiz: cnpj ? raizCnpj(cnpj) : null, email: vazio(req.body.email), obs: vazio(req.body.obs), ativo: 1 }
    ])
    res.json({ ok: true, id: r.insertId })
  })
)

rotas.patch(
  '/api/fretes/transportadoras/:id',
  auth,
  embrulhar(async (req, res) => {
    const sets = []
    const vals = []
    if ('nome' in req.body) {
      const nome = vazio(req.body.nome)
      if (!nome) return res.status(400).json({ erro: 'Informe o nome.' })
      sets.push('nome = ?')
      vals.push(nome)
    }
    if ('cnpj' in req.body) {
      const cnpj = digitos(req.body.cnpj)
      if (cnpj && cnpj.length !== 14) return res.status(400).json({ erro: 'CNPJ deve ter 14 números.' })
      if (cnpj) {
        const [[ex]] = await banco.query('SELECT nome FROM frete_transportadoras WHERE cnpj_raiz = ? AND id <> ?', [
          raizCnpj(cnpj),
          req.params.id
        ])
        if (ex) return res.status(400).json({ erro: `Este CNPJ já está cadastrado como ${ex.nome}.` })
      }
      sets.push('cnpj = ?', 'cnpj_raiz = ?')
      vals.push(cnpj, cnpj ? raizCnpj(cnpj) : null)
    }
    for (const k of ['email', 'obs']) {
      if (k in req.body) {
        sets.push(`${k} = ?`)
        vals.push(vazio(req.body[k]))
      }
    }
    if ('ativo' in req.body) {
      sets.push('ativo = ?')
      vals.push(req.body.ativo ? 1 : 0)
    }
    if (!sets.length) return res.json({ ok: true })
    vals.push(req.params.id)
    await banco.query(`UPDATE frete_transportadoras SET ${sets.join(', ')} WHERE id = ?`, vals)
    res.json({ ok: true })
  })
)

const CAMPOS_TABELA = {
  descricao: (v) => vazio(v),
  uf_origem: (v) => (vazio(v) ? String(v).trim().toUpperCase().slice(0, 2) : null),
  cidade_origem: (v) => vazio(v),
  uf_destino: (v) => (vazio(v) ? String(v).trim().toUpperCase().slice(0, 2) : null),
  cidade_destino: (v) => vazio(v),
  peso_min: (v) => numeroOuNulo(v),
  peso_max: (v) => numeroOuNulo(v),
  valor_kg: (v) => numeroOuNulo(v) || 0,
  valor_fixo: (v) => numeroOuNulo(v) || 0,
  frete_minimo: (v) => numeroOuNulo(v) || 0,
  ad_valorem_pct: (v) => numeroOuNulo(v) || 0,
  gris_pct: (v) => numeroOuNulo(v) || 0,
  gris_minimo: (v) => numeroOuNulo(v) || 0,
  pedagio_100kg: (v) => numeroOuNulo(v) || 0,
  taxa_despacho: (v) => numeroOuNulo(v) || 0,
  icms_incluso: (v) => (v ? 1 : 0),
  tolerancia_pct: (v) => (numeroOuNulo(v) == null ? 2 : numeroOuNulo(v)),
  vigencia_inicio: (v) => dataOuNulo(v),
  vigencia_fim: (v) => dataOuNulo(v),
  ativo: (v) => (v === false || v === 0 || v === '0' ? 0 : 1),
  obs: (v) => vazio(v)
}

function camposTabela(body, parcial) {
  const out = {}
  for (const [k, conv] of Object.entries(CAMPOS_TABELA)) {
    if (!parcial || k in body) out[k] = conv(body[k])
  }
  return out
}

rotas.get(
  '/api/fretes/transportadoras/:id/tabelas',
  auth,
  embrulhar(async (req, res) => {
    const [tabelas] = await banco.query(
      'SELECT * FROM frete_tabelas WHERE transportadora_id = ? ORDER BY ativo DESC, uf_destino, cidade_destino, peso_min',
      [req.params.id]
    )
    const [taxas] = await banco.query('SELECT * FROM frete_taxas_permitidas WHERE transportadora_id = ? ORDER BY nome', [
      req.params.id
    ])
    res.json({ tabelas, taxas })
  })
)

rotas.post(
  '/api/fretes/tabelas',
  auth,
  embrulhar(async (req, res) => {
    if (!req.body.transportadora_id) return res.status(400).json({ erro: 'Transportadora não informada.' })
    const [r] = await banco.query('INSERT INTO frete_tabelas SET ?', [
      { ...camposTabela(req.body, false), transportadora_id: Number(req.body.transportadora_id) }
    ])
    await auditarTudo()
    res.json({ ok: true, id: r.insertId })
  })
)

rotas.patch(
  '/api/fretes/tabelas/:id',
  auth,
  embrulhar(async (req, res) => {
    const campos = camposTabela(req.body, true)
    if (Object.keys(campos).length) await banco.query('UPDATE frete_tabelas SET ? WHERE id = ?', [campos, req.params.id])
    await auditarTudo()
    res.json({ ok: true })
  })
)

rotas.delete(
  '/api/fretes/tabelas/:id',
  auth,
  embrulhar(async (req, res) => {
    await banco.query('DELETE FROM frete_tabelas WHERE id = ?', [req.params.id])
    await auditarTudo()
    res.json({ ok: true })
  })
)

rotas.post(
  '/api/fretes/taxas',
  auth,
  embrulhar(async (req, res) => {
    const nome = vazio(req.body.nome)
    if (!nome || !req.body.transportadora_id) return res.status(400).json({ erro: 'Informe o nome da taxa.' })
    const [r] = await banco.query('INSERT INTO frete_taxas_permitidas SET ?', [
      {
        transportadora_id: Number(req.body.transportadora_id),
        nome,
        valor_maximo: numeroOuNulo(req.body.valor_maximo),
        moeda: ['USD', 'EUR'].includes(String(req.body.moeda || '').toUpperCase()) ? String(req.body.moeda).toUpperCase() : 'BRL',
        obs: vazio(req.body.obs)
      }
    ])
    await auditarTudo()
    res.json({ ok: true, id: r.insertId })
  })
)

rotas.delete(
  '/api/fretes/taxas/:id',
  auth,
  embrulhar(async (req, res) => {
    await banco.query('DELETE FROM frete_taxas_permitidas WHERE id = ?', [req.params.id])
    await auditarTudo()
    res.json({ ok: true })
  })
)

rotas.get(
  '/api/fretes/automacao',
  auth,
  embrulhar(async (req, res) => {
    const email = configuracaoEmail()
    const ler = async (k) => (await lerConfig(k)) || null
    res.json({
      pdf: { ativo: true, ia: leituraComIa() },
      email: {
        ativo: !!email,
        conta: email ? email.auth.user : null,
        ultima: await ler('email_ultima_execucao'),
        erro: await ler('email_ultimo_erro'),
        resultado: json(await ler('email_ultimo_resultado'), null)
      },
      cnpj_pietrobon: true,
      ciclo: await ler('ciclo_ultima_execucao')
    })
  })
)

rotas.post(
  '/api/fretes/automacao/executar',
  auth,
  embrulhar(async (req, res) => {
    res.json(await cicloFretes())
  })
)

module.exports = rotas
