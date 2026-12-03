const { banco } = require('../config/banco')
const { enviarEmail, enviarPush, podeEnviarHoje } = require('../servicos/notificacoes')
const { lerCaixaEmail } = require('../servicos/fretes/caixa-email')
const { consultarSefaz } = require('../servicos/fretes/sefaz-cte')
const { auditarTudo } = require('../servicos/fretes/auditoria')
const { gravarConfig } = require('../servicos/fretes/estrutura')

const UMA_HORA = 60 * 60 * 1000
const URL_TELA = '/HTML/fretes/auditoria.html'

const brl = (n) => 'R$ ' + (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

function horaEmSaoPaulo() {
  return Number(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hour12: false }).format(new Date())
  )
}

const alertasLigados = () => String(process.env.FRETES_ALERTAS || '').toLowerCase() === 'ligado'

async function notificarDivergencias() {
  if (!alertasLigados()) return
  const hora = horaEmSaoPaulo()
  if (hora < 8 || hora >= 19) return
  const [lista] = await banco.query(
    `SELECT d.*, t.nome AS transportadora FROM frete_divergencias d
     LEFT JOIN frete_transportadoras t ON t.id = d.transportadora_id
     WHERE d.status = 'aberta' AND d.notificado = 0 AND d.gravidade <> 'info'
     ORDER BY FIELD(d.gravidade, 'alta', 'media'), d.diferenca DESC`
  )
  if (!lista.length) return
  if (!(await podeEnviarHoje('fretes_divergencias'))) return
  const total = lista.reduce((s, d) => s + (Number(d.diferenca) > 0 ? Number(d.diferenca) : 0), 0)
  const linhas = lista
    .slice(0, 40)
    .map(
      (d) => `<tr>
        <td style="padding:8px;border-bottom:1px solid #f0d0d0;"><strong style="color:${d.gravidade === 'alta' ? '#c12028' : '#b45309'}">${esc(d.titulo)}</strong><br>
        <span style="color:#555;font-size:0.85rem;">${esc(d.descricao)}</span></td>
        <td style="padding:8px;border-bottom:1px solid #f0d0d0;text-align:right;white-space:nowrap;">${d.diferenca != null ? brl(d.diferenca) : '—'}</td></tr>`
    )
    .join('')
  const corpo = `
    <p style="font-size:1rem;margin:0 0 12px;"><strong>${lista.length} nova(s) divergência(s) em fretes</strong>${total ? ` · ${brl(total)} em possível cobrança indevida` : ''}.</p>
    <table style="width:100%;border-collapse:collapse;font-size:0.9rem;">${linhas}</table>
    ${lista.length > 40 ? `<p style="color:#555;">E mais ${lista.length - 40}...</p>` : ''}
    <p style="margin-top:18px;">Abra a tela <strong>Auditoria de fretes</strong> no Hub para contestar ou aceitar cada item.</p>`
  await enviarEmail(`Fretes: ${lista.length} divergência(s) para conferir`, corpo)
  await enviarPush(
    'Auditoria de fretes',
    `${lista.length} divergência(s) nova(s)${total ? ` · ${brl(total)}` : ''}`,
    URL_TELA,
    'fretes_divergencias'
  )
  await banco.query('UPDATE frete_divergencias SET notificado = 1 WHERE id IN (?)', [lista.map((d) => d.id)])
}

let rodando = false

async function cicloFretes({ forcarSefaz = false } = {}) {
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
      resultado.sefaz = await consultarSefaz({ forcar: forcarSefaz })
    } catch (e) {
      resultado.sefaz = { ativo: true, erro: e.message }
      console.error('Fretes · SEFAZ:', e.message)
    }
    try {
      resultado.auditoria = await auditarTudo()
    } catch (e) {
      resultado.auditoria = { erro: e.message }
      console.error('Fretes · auditoria:', e.message)
    }
    try {
      await notificarDivergencias()
    } catch (e) {
      console.error('Fretes · notificação:', e.message)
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

module.exports = { iniciarRotinasFretes, cicloFretes, notificarDivergencias, alertasLigados }
