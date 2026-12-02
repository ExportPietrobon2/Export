const zlib = require('zlib')

function lerZip(buffer) {
  const arquivos = []
  let fimDiretorio = -1
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      fimDiretorio = i
      break
    }
  }
  if (fimDiretorio < 0) throw new Error('Arquivo ZIP inválido.')
  const total = buffer.readUInt16LE(fimDiretorio + 10)
  let pos = buffer.readUInt32LE(fimDiretorio + 16)
  for (let n = 0; n < total && n < 500; n++) {
    if (buffer.readUInt32LE(pos) !== 0x02014b50) break
    const metodo = buffer.readUInt16LE(pos + 10)
    const tamanhoComprimido = buffer.readUInt32LE(pos + 20)
    const tamNome = buffer.readUInt16LE(pos + 28)
    const tamExtra = buffer.readUInt16LE(pos + 30)
    const tamComentario = buffer.readUInt16LE(pos + 32)
    const local = buffer.readUInt32LE(pos + 42)
    const nome = buffer.slice(pos + 46, pos + 46 + tamNome).toString('utf8')
    pos += 46 + tamNome + tamExtra + tamComentario
    if (nome.endsWith('/')) continue
    const inicioDados = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
    const dados = buffer.slice(inicioDados, inicioDados + tamanhoComprimido)
    let conteudo
    if (metodo === 0) conteudo = dados
    else if (metodo === 8) conteudo = zlib.inflateRawSync(dados)
    else continue
    arquivos.push({ nome: nome.split('/').pop(), conteudo })
  }
  return arquivos
}

module.exports = { lerZip }
