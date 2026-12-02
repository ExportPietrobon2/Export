const { processarArquivo } = require('./importacao')
const { gravarConfig } = require('./estrutura')

const EXTENSOES = /\.(xml|pdf|zip)$/i
const TIPOS = /(xml|pdf|zip)/i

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
    pastaLidos: process.env.FRETES_IMAP_PASTA_LIDOS || ''
  }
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
  const cliente = new ImapFlow({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: cfg.auth,
    logger: false
  })
  const resumo = { ativo: true, emails: 0, arquivos: 0, documentos: 0, erros: [] }
  await cliente.connect()
  try {
    const trava = await cliente.getMailboxLock(cfg.pasta)
    try {
      const naoLidos = ((await cliente.search({ seen: false }, { uid: true })) || []).slice(0, 50)
      const mensagens = []
      if (naoLidos.length) {
        for await (const msg of cliente.fetch(naoLidos.join(','), { uid: true, source: true }, { uid: true })) {
          mensagens.push({ uid: msg.uid, source: msg.source })
        }
      }
      const processados = []
      for (const m of mensagens) {
        resumo.emails++
        try {
          const email = await simpleParser(m.source)
          const anexos = (email.attachments || []).filter(
            (a) => EXTENSOES.test(a.filename || '') || TIPOS.test(a.contentType || '')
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
          processados.push(m.uid)
        } catch (e) {
          resumo.erros.push(`E-mail ${m.uid}: ${e.message}`)
        }
      }
      if (processados.length) {
        await cliente.messageFlagsAdd(processados.join(','), ['\\Seen'], { uid: true })
        if (cfg.pastaLidos) {
          await cliente.messageMove(processados.join(','), cfg.pastaLidos, { uid: true }).catch(() => {})
        }
      }
    } finally {
      trava.release()
    }
  } finally {
    await cliente.logout().catch(() => {})
  }
  await gravarConfig('email_ultima_execucao', new Date().toISOString())
  await gravarConfig('email_ultimo_resultado', JSON.stringify(resumo))
  return resumo
}

module.exports = { lerCaixaEmail, configuracaoEmail }
