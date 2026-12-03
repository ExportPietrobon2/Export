const { lerCaixaEmail } = require('../servicos/fretes/caixa-email')
const { auditarTudo } = require('../servicos/fretes/auditoria')
const { gravarConfig } = require('../servicos/fretes/estrutura')

const UMA_HORA = 60 * 60 * 1000

let rodando = false

async function cicloFretes() {
  if (rodando) return { ocupado: true }
  rodando = true
  const resultado = {}
  try {
    try {
      resultado.email = await lerCaixaEmail()
      await gravarConfig('email_ultimo_erro', '')
    } catch (e) {
      resultado.email = { ativo: true, erro: e.message }
      await gravarConfig('email_ultimo_erro', e.message).catch(() => {})
      console.error('Fretes · e-mail:', e.message)
    }
    try {
      resultado.auditoria = await auditarTudo()
    } catch (e) {
      resultado.auditoria = { erro: e.message }
      console.error('Fretes · auditoria:', e.message)
    }
    await gravarConfig('ciclo_ultima_execucao', new Date().toISOString()).catch(() => {})
  } finally {
    rodando = false
  }
  return resultado
}

function iniciarRotinasFretes() {
  setTimeout(() => cicloFretes().catch(() => {}), 2 * 60 * 1000)
  setInterval(() => cicloFretes().catch(() => {}), UMA_HORA)
}

module.exports = { iniciarRotinasFretes, cicloFretes }
