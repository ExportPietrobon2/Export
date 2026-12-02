const zlib = require('zlib')

const WIN_ANSI_EXTRA = {
  128: '€', 130: '‚', 131: 'ƒ', 132: '„', 133: '…', 134: '†', 135: '‡', 136: 'ˆ', 137: '‰', 138: 'Š', 139: '‹', 140: 'Œ',
  142: 'Ž', 145: '‘', 146: '’', 147: '“', 148: '”', 149: '•', 150: '–', 151: '—', 152: '˜', 153: '™', 154: 'š', 155: '›',
  156: 'œ', 158: 'ž', 159: 'Ÿ'
}

function ascii85(dados) {
  const s = dados.toString('latin1').replace(/\s/g, '').replace(/^<~/, '').replace(/~>.*$/, '')
  const out = []
  let grupo = []
  for (const c of s) {
    if (c === 'z' && grupo.length === 0) {
      out.push(0, 0, 0, 0)
      continue
    }
    const v = c.charCodeAt(0) - 33
    if (v < 0 || v > 84) continue
    grupo.push(v)
    if (grupo.length === 5) {
      let n = grupo.reduce((a, d) => a * 85 + d, 0)
      out.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255)
      grupo = []
    }
  }
  if (grupo.length) {
    const faltam = 5 - grupo.length
    while (grupo.length < 5) grupo.push(84)
    let n = grupo.reduce((a, d) => a * 85 + d, 0)
    const bytes = [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
    out.push(...bytes.slice(0, 4 - faltam))
  }
  return Buffer.from(out)
}

function inflar(dados) {
  try {
    return zlib.inflateSync(dados)
  } catch (_) {
    try {
      return zlib.inflateRawSync(dados.slice(2))
    } catch (__) {
      try {
        return zlib.inflateSync(dados, { finishFlush: zlib.constants.Z_SYNC_FLUSH })
      } catch (___) {
        return null
      }
    }
  }
}

class Leitor {
  constructor(s, pos = 0) {
    this.s = s
    this.i = pos
  }
  espacos() {
    const s = this.s
    while (this.i < s.length) {
      const c = s[this.i]
      if (c === '%') {
        while (this.i < s.length && s[this.i] !== '\n' && s[this.i] !== '\r') this.i++
      } else if (c === ' ' || c === '\n' || c === '\r' || c === '\t' || c === '\f' || c === '\0') this.i++
      else break
    }
  }
  token() {
    this.espacos()
    const s = this.s
    if (this.i >= s.length) return null
    const c = s[this.i]
    if (c === '(') return { t: 'str', v: this.literal() }
    if (c === '<' && s[this.i + 1] === '<') {
      this.i += 2
      return { t: '<<' }
    }
    if (c === '>' && s[this.i + 1] === '>') {
      this.i += 2
      return { t: '>>' }
    }
    if (c === '<') {
      const fim = s.indexOf('>', this.i)
      const hex = s.slice(this.i + 1, fim).replace(/[^0-9a-fA-F]/g, '')
      this.i = fim + 1
      let bytes = ''
      for (let k = 0; k < hex.length; k += 2) bytes += String.fromCharCode(parseInt((hex.slice(k, k + 2) + '0').slice(0, 2), 16))
      return { t: 'str', v: bytes, hex: true }
    }
    if (c === '[' || c === ']' || c === '{' || c === '}') {
      this.i++
      return { t: c }
    }
    if (c === '/') {
      let j = this.i + 1
      while (j < s.length && !/[\s/[\]<>(){}%]/.test(s[j])) j++
      const nome = s.slice(this.i + 1, j).replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      this.i = j
      return { t: 'nome', v: nome }
    }
    let j = this.i
    while (j < s.length && !/[\s/[\]<>(){}%]/.test(s[j])) j++
    if (j === this.i) j++
    const palavra = s.slice(this.i, j)
    this.i = j
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(palavra)) return { t: 'num', v: Number(palavra) }
    return { t: 'op', v: palavra }
  }
  literal() {
    const s = this.s
    let profundidade = 0
    let out = ''
    this.i++
    while (this.i < s.length) {
      const c = s[this.i]
      if (c === '\\') {
        const n = s[this.i + 1]
        const mapa = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' }
        if (n in mapa) {
          out += mapa[n]
          this.i += 2
        } else if (/[0-7]/.test(n)) {
          let oct = ''
          let k = this.i + 1
          while (k < s.length && oct.length < 3 && /[0-7]/.test(s[k])) oct += s[k++]
          out += String.fromCharCode(parseInt(oct, 8) & 255)
          this.i = k
        } else if (n === '\r' || n === '\n') {
          this.i += n === '\r' && s[this.i + 2] === '\n' ? 3 : 2
        } else {
          out += n || ''
          this.i += 2
        }
        continue
      }
      if (c === '(') profundidade++
      if (c === ')') {
        if (profundidade === 0) {
          this.i++
          break
        }
        profundidade--
      }
      out += c
      this.i++
    }
    return out
  }
  valor() {
    const tk = this.token()
    if (!tk) return null
    if (tk.t === '<<') {
      const d = {}
      for (;;) {
        const k = this.token()
        if (!k || k.t === '>>') break
        if (k.t === 'nome') d[k.v] = this.valor()
      }
      return d
    }
    if (tk.t === '[') {
      const a = []
      for (;;) {
        const pos = this.i
        const k = this.token()
        if (!k || k.t === ']') break
        this.i = pos
        a.push(this.valor())
      }
      return a
    }
    if (tk.t === 'num') {
      const pos = this.i
      const a = this.token()
      const b = this.token()
      if (a && a.t === 'num' && b && b.t === 'op' && b.v === 'R') return { ref: tk.v }
      this.i = pos
      return tk.v
    }
    if (tk.t === 'nome') return { nome: tk.v }
    if (tk.t === 'str') return { str: tk.v }
    if (tk.t === 'op') return tk.v === 'true' ? true : tk.v === 'false' ? false : tk.v === 'null' ? null : { op: tk.v }
    return null
  }
}

function lerObjetos(buf) {
  const s = buf.toString('latin1')
  const objetos = new Map()
  const re = /(\d+)\s+(\d+)\s+obj\b/g
  let m
  while ((m = re.exec(s))) {
    const num = Number(m[1])
    const l = new Leitor(s, re.lastIndex)
    let valor
    try {
      valor = l.valor()
    } catch (_) {
      continue
    }
    const obj = { valor, stream: null }
    const depois = s.slice(l.i, l.i + 30)
    const sm = /^\s*stream\r?\n/.exec(depois)
    if (sm && valor && typeof valor === 'object') {
      const ini = l.i + sm[0].length
      let tam = typeof valor.Length === 'number' ? valor.Length : -1
      if (tam < 0 || s.slice(ini + tam, ini + tam + 30).search(/endstream/) < 0) {
        tam = s.indexOf('endstream', ini) - ini
        while (tam > 0 && (s[ini + tam - 1] === '\n' || s[ini + tam - 1] === '\r')) tam--
      }
      obj.bruto = buf.slice(ini, ini + tam)
      re.lastIndex = ini + tam
    }
    objetos.set(num, obj)
  }
  for (const [, o] of [...objetos]) {
    if (o.valor && o.valor.Type && o.valor.Type.nome === 'ObjStm' && o.bruto) {
      const dados = dadosDoStream(o, objetos)
      if (!dados) continue
      const txt = dados.toString('latin1')
      const n = o.valor.N
      const primeiro = o.valor.First
      const cab = new Leitor(txt)
      const pares = []
      for (let k = 0; k < n; k++) {
        const a = cab.token()
        const b = cab.token()
        if (a && b) pares.push([a.v, b.v])
      }
      for (const [num, desloc] of pares) {
        if (objetos.has(num)) continue
        try {
          objetos.set(num, { valor: new Leitor(txt, primeiro + desloc).valor(), stream: null })
        } catch (_) {}
      }
    }
  }
  return objetos
}

function resolver(v, objetos) {
  let guarda = 0
  while (v && typeof v === 'object' && 'ref' in v && guarda++ < 20) {
    const o = objetos.get(v.ref)
    v = o ? o.valor : null
  }
  return v
}

function dadosDoStream(o, objetos) {
  if (!o || !o.bruto) return null
  if (o.dados !== undefined) return o.dados
  let filtros = resolver(o.valor.Filter, objetos)
  if (!filtros) filtros = []
  if (!Array.isArray(filtros)) filtros = [filtros]
  let d = o.bruto
  for (const f of filtros) {
    const nome = f && f.nome
    if (nome === 'FlateDecode' || nome === 'Fl') d = inflar(d)
    else if (nome === 'ASCIIHexDecode' || nome === 'AHx') d = Buffer.from(d.toString('latin1').replace(/[^0-9a-fA-F]/g, ''), 'hex')
    else if (nome === 'ASCII85Decode' || nome === 'A85') d = ascii85(d)
    else {
      d = null
    }
    if (!d) break
  }
  o.dados = d
  return d
}

function streamDe(ref, objetos) {
  const o = ref && typeof ref === 'object' && 'ref' in ref ? objetos.get(ref.ref) : null
  return dadosDoStream(o, objetos)
}

function lerCMap(dados) {
  const s = dados.toString('latin1')
  const mapa = new Map()
  let bytes = 1
  const espaco = /begincodespacerange\s*<([0-9a-fA-F]+)>/.exec(s)
  if (espaco) bytes = Math.max(1, espaco[1].length / 2)
  const hexParaTexto = (h) => {
    let out = ''
    for (let k = 0; k + 4 <= h.length; k += 4) out += String.fromCharCode(parseInt(h.slice(k, k + 4), 16))
    if (h.length === 2) out = String.fromCharCode(parseInt(h, 16))
    return out
  }
  for (const bloco of s.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const p of bloco[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) {
      mapa.set(parseInt(p[1], 16), hexParaTexto(p[2]))
      bytes = Math.max(bytes, p[1].length / 2)
    }
  }
  for (const bloco of s.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const p of bloco[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g)) {
      const ini = parseInt(p[1], 16)
      const fim = parseInt(p[2], 16)
      if (fim - ini > 65535) continue
      if (p[3][0] === '[') {
        const itens = [...p[3].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => hexParaTexto(x[1]))
        for (let c = ini; c <= fim; c++) mapa.set(c, itens[c - ini] || '')
      } else {
        const h = p[3].slice(1, -1)
        const base = parseInt(h.slice(-4) || '0', 16)
        const prefixo = hexParaTexto(h.slice(0, -4))
        for (let c = ini; c <= fim; c++) mapa.set(c, prefixo + String.fromCharCode(base + c - ini))
      }
      bytes = Math.max(bytes, p[1].length / 2)
    }
  }
  return { mapa, bytes }
}

function montarFonte(ref, objetos) {
  const f = resolver(ref, objetos) || {}
  let cmap = null
  if (f.ToUnicode) {
    const d = streamDe(f.ToUnicode, objetos)
    if (d) cmap = lerCMap(d)
  }
  const tipo0 = f.Subtype && f.Subtype.nome === 'Type0'
  const dif = new Map()
  const enc = resolver(f.Encoding, objetos)
  if (enc && enc.Differences) {
    let codigo = 0
    for (const item of enc.Differences) {
      if (typeof item === 'number') codigo = item
      else if (item && item.nome) {
        const n = item.nome
        const u = /^uni([0-9A-F]{4})$/.exec(n)
        dif.set(codigo++, u ? String.fromCharCode(parseInt(u[1], 16)) : n.length === 1 ? n : NOMES_GLIFOS[n] || '')
      }
    }
  }
  const larguras = new Map()
  let larguraPadrao = 500
  if (tipo0) {
    const desc = resolver((resolver(f.DescendantFonts, objetos) || [])[0], objetos) || {}
    larguraPadrao = typeof desc.DW === 'number' ? desc.DW : 1000
    const w = resolver(desc.W, objetos) || []
    for (let k = 0; k < w.length; ) {
      const ini = w[k]
      if (Array.isArray(w[k + 1])) {
        w[k + 1].forEach((v, j) => larguras.set(ini + j, Number(v)))
        k += 2
      } else {
        for (let c = ini; c <= w[k + 1]; c++) larguras.set(c, Number(w[k + 2]))
        k += 3
      }
    }
  } else {
    const ws = resolver(f.Widths, objetos)
    const primeiro = Number(f.FirstChar) || 0
    if (Array.isArray(ws)) ws.forEach((v, j) => larguras.set(primeiro + j, Number(resolver(v, objetos)) || 0))
    const descritor = resolver(f.FontDescriptor, objetos)
    if (descritor && typeof descritor.MissingWidth === 'number') larguraPadrao = descritor.MissingWidth
  }
  return {
    largura(bytes) {
      const passo = cmap ? cmap.bytes : tipo0 ? 2 : 1
      let total = 0
      for (let k = 0; k < bytes.length; k += passo) {
        let c = 0
        for (let b = 0; b < passo; b++) c = c * 256 + (bytes.charCodeAt(k + b) || 0)
        total += larguras.has(c) ? larguras.get(c) : larguraPadrao
      }
      return total
    },
    decodificar(bytes) {
      let out = ''
      const largura = cmap ? cmap.bytes : tipo0 ? 2 : 1
      for (let k = 0; k < bytes.length; k += largura) {
        let c = 0
        for (let b = 0; b < largura; b++) c = c * 256 + (bytes.charCodeAt(k + b) || 0)
        if (cmap && cmap.mapa.has(c)) out += cmap.mapa.get(c)
        else if (dif.has(c)) out += dif.get(c)
        else if (largura === 1) out += WIN_ANSI_EXTRA[c] || String.fromCharCode(c)
      }
      return out
    }
  }
}

const NOMES_GLIFOS = {
  space: ' ', period: '.', comma: ',', hyphen: '-', slash: '/', colon: ':', zero: '0', one: '1', two: '2', three: '3',
  four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', parenleft: '(', parenright: ')', percent: '%',
  ccedilla: 'ç', Ccedilla: 'Ç', atilde: 'ã', otilde: 'õ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú',
  acircumflex: 'â', ecircumflex: 'ê', ocircumflex: 'ô', agrave: 'à', Atilde: 'Ã', Otilde: 'Õ', Aacute: 'Á', Eacute: 'É',
  Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', degree: '°', ordmasculine: 'º', ordfeminine: 'ª'
}

const multiplicar = (a, b) => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5]
]

function interpretar(conteudo, recursos, objetos, ctmInicial, pedacos, profundidade = 0) {
  if (profundidade > 5) return
  const fontes = {}
  const dicFontes = resolver(recursos && recursos.Font, objetos) || {}
  const xobjs = resolver(recursos && recursos.XObject, objetos) || {}
  const fonte = (nome) => {
    if (!fontes[nome]) fontes[nome] = montarFonte(dicFontes[nome], objetos)
    return fontes[nome]
  }
  const l = new Leitor(conteudo.toString('latin1'))
  const pilha = []
  let ctm = ctmInicial
  const estados = []
  let tm = [1, 0, 0, 1, 0, 0]
  let tlm = [1, 0, 0, 1, 0, 0]
  let fonteAtual = null
  let tamanho = 10
  let entrelinha = 0
  let espacoLetra = 0
  let espacoPalavra = 0
  let escalaH = 1
  const avancar = (unidades, qtdLetras, qtdEspacos) =>
    ((unidades / 1000) * tamanho + espacoLetra * qtdLetras + espacoPalavra * qtdEspacos) * escalaH
  const emitir = (texto, avanco) => {
    const m = multiplicar(tm, ctm)
    const novo = multiplicar([1, 0, 0, 1, avanco, 0], tm)
    const fim = multiplicar(novo, ctm)
    if (texto) {
      const escala = Math.hypot(m[2], m[3]) * tamanho || tamanho
      pedacos.push({ x: m[4], y: m[5], xf: fim[4], h: escala, t: texto })
    }
    tm = novo
  }
  const mostrar = (bytes) => {
    const texto = fonteAtual.decodificar(bytes)
    const espacos = (texto.match(/ /g) || []).length
    emitir(texto, avancar(fonteAtual.largura(bytes), texto.length, espacos))
  }
  for (;;) {
    const tk = l.token()
    if (!tk) break
    if (tk.t !== 'op') {
      if (tk.t === '<<') {
        l.i -= 2
        pilha.push(l.valor())
      } else if (tk.t === '[') {
        l.i -= 1
        pilha.push(l.valor())
      } else pilha.push(tk.t === 'nome' ? { nome: tk.v } : tk.t === 'str' ? { str: tk.v } : tk.v)
      continue
    }
    const op = tk.v
    const a = pilha.splice(0)
    if (op === 'BI') {
      const fim = l.s.indexOf('EI', l.i)
      l.i = fim < 0 ? l.s.length : fim + 2
      continue
    }
    if (op === 'q') estados.push(ctm)
    else if (op === 'Q') ctm = estados.pop() || ctm
    else if (op === 'cm' && a.length >= 6) ctm = multiplicar(a.slice(-6), ctm)
    else if (op === 'BT') {
      tm = [1, 0, 0, 1, 0, 0]
      tlm = tm
    } else if (op === 'Tf') {
      fonteAtual = a[0] && a[0].nome ? fonte(a[0].nome) : fonteAtual
      tamanho = Number(a[1]) || tamanho
    } else if (op === 'TL') entrelinha = Number(a[0]) || 0
    else if (op === 'Td' || op === 'TD') {
      if (op === 'TD') entrelinha = -Number(a[1])
      tlm = multiplicar([1, 0, 0, 1, Number(a[0]) || 0, Number(a[1]) || 0], tlm)
      tm = tlm
    } else if (op === 'Tm' && a.length >= 6) {
      tlm = a.slice(-6).map(Number)
      tm = tlm
    } else if (op === 'T*') {
      tlm = multiplicar([1, 0, 0, 1, 0, -entrelinha], tlm)
      tm = tlm
    } else if (op === 'Tj' || op === "'" || op === '"') {
      if (op !== 'Tj') {
        tlm = multiplicar([1, 0, 0, 1, 0, -entrelinha], tlm)
        tm = tlm
      }
      const s = a[a.length - 1]
      if (s && s.str != null && fonteAtual) mostrar(s.str)
    } else if (op === 'TJ') {
      const arr = Array.isArray(a[0]) ? a[0] : []
      for (const item of arr) {
        if (item && item.str != null && fonteAtual) mostrar(item.str)
        else if (typeof item === 'number') emitir('', (-item / 1000) * tamanho * escalaH)
      }
    } else if (op === 'Tc') espacoLetra = Number(a[0]) || 0
    else if (op === 'Tw') espacoPalavra = Number(a[0]) || 0
    else if (op === 'Tz') escalaH = (Number(a[0]) || 100) / 100
    else if (op === 'Do' && a[0] && a[0].nome) {
      const ref = xobjs[a[0].nome]
      const o = ref && ref.ref != null ? objetos.get(ref.ref) : null
      if (o && o.valor && o.valor.Subtype && o.valor.Subtype.nome === 'Form') {
        const d = dadosDoStream(o, objetos)
        const matriz = Array.isArray(o.valor.Matrix) ? o.valor.Matrix.map(Number) : [1, 0, 0, 1, 0, 0]
        if (d) interpretar(d, resolver(o.valor.Resources, objetos) || recursos, objetos, multiplicar(matriz, ctm), pedacos, profundidade + 1)
      }
    }
  }
}

function montarLinhas(pedacos) {
  const ordenados = pedacos
    .filter((p) => p.t && p.t.trim())
    .sort((a, b) => b.y - a.y || a.x - b.x)
  const linhas = []
  for (const p of ordenados) {
    const tolerancia = Math.max(2, p.h * 0.4)
    let linha = linhas.find((l) => Math.abs(l.y - p.y) <= tolerancia)
    if (!linha) {
      linha = { y: p.y, itens: [] }
      linhas.push(linha)
    }
    linha.itens.push(p)
  }
  return linhas
    .sort((a, b) => b.y - a.y)
    .map((l) => {
      let out = ''
      let fimAnterior = null
      for (const i of l.itens.sort((a, b) => a.x - b.x)) {
        const colado = fimAnterior != null && i.x - fimAnterior < i.h * 0.18
        out += (out && !colado ? ' ' : '') + i.t
        fimAnterior = i.xf != null ? i.xf : i.x
      }
      return out.replace(/\s+/g, ' ').trim()
    })
}

function textoDoPdf(buffer) {
  const objetos = lerObjetos(buffer)
  const paginas = []
  const visitar = (ref, herdados, guarda = 0) => {
    if (guarda > 50) return
    const no = resolver(ref, objetos)
    if (!no) return
    const recursos = no.Resources ? resolver(no.Resources, objetos) : herdados
    if (no.Type && no.Type.nome === 'Pages') {
      for (const filho of resolver(no.Kids, objetos) || []) visitar(filho, recursos, guarda + 1)
    } else if (no.Type && no.Type.nome === 'Page') paginas.push({ no, recursos })
  }
  let catalogo = null
  for (const [, o] of objetos) {
    if (o.valor && o.valor.Type && o.valor.Type.nome === 'Catalog') catalogo = o.valor
  }
  if (catalogo) visitar(catalogo.Pages, null)
  if (!paginas.length) {
    for (const [, o] of objetos) {
      if (o.valor && o.valor.Type && o.valor.Type.nome === 'Page') paginas.push({ no: o.valor, recursos: resolver(o.valor.Resources, objetos) })
    }
  }
  const textoPaginas = []
  for (const { no, recursos } of paginas.slice(0, 30)) {
    let conteudos = resolver(no.Contents, objetos)
    const refs = Array.isArray(conteudos) ? conteudos : [no.Contents]
    const partes = refs.map((r) => streamDe(r, objetos)).filter(Boolean)
    if (!partes.length) continue
    const pedacos = []
    try {
      interpretar(Buffer.concat(partes.flatMap((p) => [p, Buffer.from('\n')])), recursos, objetos, [1, 0, 0, 1, 0, 0], pedacos)
    } catch (_) {}
    textoPaginas.push(montarLinhas(pedacos).join('\n'))
  }
  return textoPaginas.join('\n\f\n')
}

module.exports = { textoDoPdf }
