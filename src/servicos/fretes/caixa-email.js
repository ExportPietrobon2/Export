const { banco } = require('../../config/banco')
const { processarArquivo } = require('./importacao')
const { lerConfig, gravarConfig } = require('./estrutura')

const MAX_EMAILS_POR_CICLO = 300
const ASSUNTO_DE_FRETE = /(ct-?e\b|\bctes?\b|dacte|conhecimento|fatura|\bfat\b|boleto|duplicata|frete|cobran[çc]a)/i
const ANEXO_ACEITO = /\.(xml|pdf|zip)$/i

function configuracaoEmail() {
  const host = process.env.FRETES_IMAP_HOST
  const usuario = process.env.FRETES_IMAP_USUARIO
  const senha = process.env.FRETES_IMAP_SENHA
  if (!host || !usuario || !senha) return null
  return {
    host,
    port: Number(process.env.FRETES_IMAP_PORTA || 993),
    secure: process.env.FRETES_IMAP_SSL !== 'false',
    auth: { user: usuario, pass: senha },
    pasta: process.env.FRETES_IMAP_PASTA || 'INBOX',
    diasIniciais: Math.max(1, Number(process.env.FRETES_IMAP_DIAS || 3))
  }
}

function anexosDaEstrutura(no, lista = []) {
  if (!no) return lista
  const nome =
    (no.dispositionParameters && no.dispositionParameters.filename) || (no.parameters && no.parameters.name) || ''
  const tipo = String(no.type || '').toLowerCase()
  if (nome || /pdf|xml|zip/.test(tipo)) {
    if (!/^multipart\//.test(tipo)) lista.push({ nome, tipo })
  }
  for (const filho of no.childNodes || []) anexosDaEstrutura(filho, lista)
  return lista
}

async function emailsDasTransportadoras() {
  try {
    const [rows] = await banco.query("SELECT email FROM frete_transportadoras WHERE email IS NOT NULL AND email <> ''")
    const enderecos = new Set()
    const dominios = new Set()
    for (const r of rows) {
      for (const e of String(r.email).split(/[;,\s]+/)) {
        const limpo = e.trim().toLowerCase()
        if (!limpo.includes('@')) continue
        enderecos.add(limpo)
        dominios.add(limpo.split('@')[1])
      }
    }
    return { enderecos, dominios }
  } catch (_) {
    return { enderecos: new Set(), dominios: new Set() }
  }
}

function ehDeFrete(msg, anexos, conhecidos) {
  const remetente = String((msg.envelope && msg.envelope.from && msg.envelope.from[0] && msg.envelope.from[0].address) || '').toLowerCase()
  const dominio = remetente.split('@')[1] || ''
  if (conhecidos.enderecos.has(remetente) || (dominio && conhecidos.dominios.has(dominio))) return true
  const assunto = String((msg.envelope && msg.envelope.subject) || '')
  if (ASSUNTO_DE_FRETE.test(assunto)) return true
  return anexos.some((a) => ASSUNTO_DE_FRETE.test(a.nome) || /\.xml$/i.test(a.nome) || /xml/.test(a.tipo))
}

async function lerCaixaEmail() {
  const cfg = configuracaoEmail()
  if (!cfg) return { ativo: false }
  let ImapFlow
  let simpleParser
  try {
    ImapFlow = require('imapflow').ImapFlow
    simpleParser = require('mailparser').simpleParser
  } catch (e) {
    throw new Error('Pacotes imapflow/mailparser não instalados (rode npm install).')
  }
  const cliente = new ImapFlow({ host: cfg.host, port: cfg.port, secure: cfg.secure, auth: cfg.auth, logger: false })
  const resumo = { ativo: true, emails: 0, de_frete: 0, arquivos: 0, documentos: 0, erros: [] }
  await cliente.connect()
  try {
    const trava = await cliente.getMailboxLock(cfg.pasta)
    try {
      const validade = String(cliente.mailbox.uidValidity || '')
      const validadeGravada = await lerConfig('email_uid_validade')
      let ultimoUid = Number(await lerConfig('email_ultimo_uid')) || 0
      if (validadeGravada !== validade) ultimoUid = 0

      let uids
      if (ultimoUid) {
        uids = ((await cliente.search({ uid: `${ultimoUid + 1}:*` }, { uid: true })) || []).filter((u) => u > ultimoUid)
      } else {
        const desde = new Date(Date.now() - cfg.diasIniciais * 24 * 60 * 60 * 1000)
        uids = (await cliente.search({ since: desde }, { uid: true })) || []
      }
      uids.sort((a, b) => a - b)
      const lote = uids.slice(0, MAX_EMAILS_POR_CICLO)

      const candidatos = []
      if (lote.length) {
        const conhecidos = await emailsDasTransportadoras()
        for await (const msg of cliente.fetch(lote.join(','), { uid: true, envelope: true, bodyStructure: true }, { uid: true })) {
          resumo.emails++
          const anexos = anexosDaEstrutura(msg.bodyStructure).filter((a) => ANEXO_ACEITO.test(a.nome) || /pdf|xml|zip/.test(a.tipo))
          if (anexos.length && ehDeFrete(msg, anexos, conhecidos)) candidatos.push(msg.uid)
        }
      }

      for (const uid of candidatos) {
        resumo.de_frete++
        try {
          const msg = await cliente.fetchOne(String(uid), { uid: true, source: true }, { uid: true })
          if (!msg || !msg.source) continue
          const email = await simpleParser(msg.source)
          const anexos = (email.attachments || []).filter(
            (a) => ANEXO_ACEITO.test(a.filename || '') || /pdf|xml|zip/i.test(a.contentType || '')
          )
          for (const a of anexos) {
            resumo.arquivos++
            try {
              const r = await processarArquivo({
                nome: a.filename || 'anexo',
                buffer: a.content,
                origem: 'email',
                remetente: email.from && email.from.text,
                assunto: email.subject
              })
              resumo.documentos += r.resultados.filter((x) => x.novo).length
              r.resultados.filter((x) => x.tipo === 'erro').forEach((x) => resumo.erros.push(x.texto))
            } catch (e) {
              resumo.erros.push(`${a.filename}: ${e.message}`)
            }
          }
        } catch (e) {
          resumo.erros.push(`E-mail ${uid}: ${e.message}`)
        }
      }

      if (lote.length) await gravarConfig('email_ultimo_uid', lote[lote.length - 1])
      await gravarConfig('email_uid_validade', validade)
    } finally {
      trava.release()
    }
  } finally {
    await cliente.logout().catch(() => {})
  }
  resumo.erros = resumo.erros.slice(0, 20)
  await gravarConfig('email_ultima_execucao', new Date().toISOString())
  await gravarConfig('email_ultimo_resultado', JSON.stringify(resumo))
  return resumo
}

module.exports = { lerCaixaEmail, configuracaoEmail, ehDeFrete, anexosDaEstrutura }
