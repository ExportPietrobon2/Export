const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decodificar(texto) {
  return String(texto)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => {
      if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
      return ENTIDADES[e.toLowerCase()]
    })
    .trim()
}

function expressao(nome) {
  return new RegExp(`<(?:[\\w-]+:)?${nome}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${nome}>)`, 'g')
}

function blocos(xml, nome) {
  if (!xml) return []
  const lista = []
  for (const m of String(xml).matchAll(expressao(nome))) lista.push(m[1] || '')
  return lista
}

function bloco(xml, nome) {
  return blocos(xml, nome)[0] || ''
}

function texto(xml, nome) {
  if (!xml) return null
  const m = expressao(nome).exec(String(xml))
  if (!m || m[1] == null) return null
  return decodificar(m[1])
}

function numero(xml, nome) {
  const t = texto(xml, nome)
  if (t == null || t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

function atributo(xml, nome, attr) {
  if (!xml) return null
  const m = new RegExp(`<(?:[\\w-]+:)?${nome}\\s[^>]*\\b${attr}="([^"]*)"`).exec(String(xml))
  return m ? decodificar(m[1]) : null
}

function escapar(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

module.exports = { blocos, bloco, texto, numero, atributo, escapar, decodificar }
