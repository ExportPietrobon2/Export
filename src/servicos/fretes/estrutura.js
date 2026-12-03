const { banco } = require('../../config/banco')

const TABELAS = [
  `CREATE TABLE IF NOT EXISTS frete_transportadoras (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nome VARCHAR(200) NOT NULL,
    cnpj VARCHAR(14) NULL,
    cnpj_raiz CHAR(8) NULL,
    email VARCHAR(200) NULL,
    obs VARCHAR(500) NULL,
    ativo TINYINT DEFAULT 1,
    criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_transp_raiz (cnpj_raiz))`,

  `CREATE TABLE IF NOT EXISTS frete_tabelas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    transportadora_id INT NOT NULL,
    descricao VARCHAR(200) NULL,
    uf_origem CHAR(2) NULL,
    cidade_origem VARCHAR(120) NULL,
    uf_destino CHAR(2) NULL,
    cidade_destino VARCHAR(120) NULL,
    peso_min DECIMAL(12,3) NULL,
    peso_max DECIMAL(12,3) NULL,
    valor_kg DECIMAL(12,4) DEFAULT 0,
    valor_fixo DECIMAL(12,2) DEFAULT 0,
    frete_minimo DECIMAL(12,2) DEFAULT 0,
    ad_valorem_pct DECIMAL(8,4) DEFAULT 0,
    gris_pct DECIMAL(8,4) DEFAULT 0,
    gris_minimo DECIMAL(12,2) DEFAULT 0,
    pedagio_100kg DECIMAL(12,2) DEFAULT 0,
    taxa_despacho DECIMAL(12,2) DEFAULT 0,
    icms_incluso TINYINT DEFAULT 0,
    tolerancia_pct DECIMAL(6,2) DEFAULT 2,
    vigencia_inicio DATE NULL,
    vigencia_fim DATE NULL,
    ativo TINYINT DEFAULT 1,
    obs VARCHAR(500) NULL,
    INDEX idx_tab_transp (transportadora_id))`,

  `CREATE TABLE IF NOT EXISTS frete_taxas_permitidas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    transportadora_id INT NOT NULL,
    nome VARCHAR(120) NOT NULL,
    valor_maximo DECIMAL(12,2) NULL,
    obs VARCHAR(300) NULL,
    INDEX idx_taxa_transp (transportadora_id))`,

  `CREATE TABLE IF NOT EXISTS frete_anexos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    hash CHAR(64) NOT NULL,
    nome VARCHAR(255) NULL,
    tipo_mime VARCHAR(100) NULL,
    tamanho INT DEFAULT 0,
    origem VARCHAR(20) DEFAULT 'upload',
    remetente VARCHAR(255) NULL,
    assunto VARCHAR(255) NULL,
    resultado TEXT NULL,
    conteudo LONGBLOB NULL,
    criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_anexo_hash (hash))`,

  `CREATE TABLE IF NOT EXISTS frete_ctes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    chave CHAR(44) NOT NULL,
    numero VARCHAR(20) NULL,
    serie VARCHAR(5) NULL,
    tipo TINYINT DEFAULT 0,
    chave_referenciada CHAR(44) NULL,
    emissao DATE NULL,
    transportadora_id INT NULL,
    emitente_cnpj VARCHAR(14) NULL,
    emitente_nome VARCHAR(200) NULL,
    tomador_cnpj VARCHAR(14) NULL,
    tomador_nome VARCHAR(200) NULL,
    remetente_nome VARCHAR(200) NULL,
    destinatario_nome VARCHAR(200) NULL,
    uf_inicio CHAR(2) NULL,
    municipio_inicio VARCHAR(120) NULL,
    uf_fim CHAR(2) NULL,
    municipio_fim VARCHAR(120) NULL,
    peso_real DECIMAL(14,3) NULL,
    peso_cubado DECIMAL(14,3) NULL,
    peso_taxado DECIMAL(14,3) NULL,
    valor_carga DECIMAL(14,2) DEFAULT 0,
    valor_total DECIMAL(14,2) DEFAULT 0,
    valor_receber DECIMAL(14,2) DEFAULT 0,
    icms_aliquota DECIMAL(6,2) DEFAULT 0,
    icms_valor DECIMAL(14,2) DEFAULT 0,
    componentes JSON NULL,
    nfes JSON NULL,
    cancelado TINYINT DEFAULT 0,
    origem VARCHAR(20) DEFAULT 'upload',
    anexo_id INT NULL,
    xml MEDIUMTEXT NULL,
    criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_cte_chave (chave),
    INDEX idx_cte_transp_num (transportadora_id, numero),
    INDEX idx_cte_emissao (emissao))`,

  `CREATE TABLE IF NOT EXISTS frete_nfes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    chave CHAR(44) NOT NULL,
    numero VARCHAR(20) NULL,
    emissao DATE NULL,
    emitente_cnpj VARCHAR(14) NULL,
    destinatario_nome VARCHAR(200) NULL,
    valor DECIMAL(14,2) DEFAULT 0,
    peso_bruto DECIMAL(14,3) NULL,
    peso_liquido DECIMAL(14,3) NULL,
    transportadora_cnpj VARCHAR(14) NULL,
    origem VARCHAR(20) DEFAULT 'upload',
    criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_nfe_chave (chave))`,

  `CREATE TABLE IF NOT EXISTS frete_faturas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    transportadora_id INT NULL,
    numero VARCHAR(60) NOT NULL,
    emissao DATE NULL,
    vencimento DATE NULL,
    valor DECIMAL(14,2) DEFAULT 0,
    moeda VARCHAR(3) DEFAULT 'BRL',
    emitente_nome VARCHAR(200) NULL,
    emitente_cnpj VARCHAR(14) NULL,
    outras_cobrancas JSON NULL,
    situacao VARCHAR(20) DEFAULT 'a_conferir',
    origem VARCHAR(20) DEFAULT 'upload',
    anexo_id INT NULL,
    obs VARCHAR(500) NULL,
    criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_fatura (transportadora_id, numero))`,

  `CREATE TABLE IF NOT EXISTS frete_fatura_itens (
    id INT AUTO_INCREMENT PRIMARY KEY,
    fatura_id INT NOT NULL,
    numero_cte VARCHAR(20) NULL,
    chave_cte CHAR(44) NULL,
    valor_informado DECIMAL(14,2) NULL,
    cte_id INT NULL,
    INDEX idx_item_fatura (fatura_id),
    INDEX idx_item_cte (cte_id))`,

  `CREATE TABLE IF NOT EXISTS frete_boletos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    linha VARCHAR(48) NOT NULL,
    valido TINYINT DEFAULT 1,
    banco VARCHAR(3) NULL,
    valor DECIMAL(14,2) DEFAULT 0,
    vencimento DATE NULL,
    valor_impresso DECIMAL(14,2) NULL,
    vencimento_impresso DATE NULL,
    beneficiario_nome VARCHAR(200) NULL,
    beneficiario_cnpj VARCHAR(14) NULL,
    pagador_cnpj VARCHAR(14) NULL,
    numero_documento VARCHAR(60) NULL,
    transportadora_id INT NULL,
    fatura_id INT NULL,
    vinculo_manual TINYINT DEFAULT 0,
    origem VARCHAR(20) DEFAULT 'upload',
    anexo_id INT NULL,
    criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_boleto_linha (linha))`,

  `CREATE TABLE IF NOT EXISTS frete_divergencias (
    id INT AUTO_INCREMENT PRIMARY KEY,
    chave VARCHAR(190) NOT NULL,
    tipo VARCHAR(40) NOT NULL,
    gravidade VARCHAR(10) DEFAULT 'media',
    documento VARCHAR(10) NOT NULL,
    documento_id INT NULL,
    transportadora_id INT NULL,
    titulo VARCHAR(255) NOT NULL,
    descricao TEXT NULL,
    valor_cobrado DECIMAL(14,2) NULL,
    valor_esperado DECIMAL(14,2) NULL,
    diferenca DECIMAL(14,2) NULL,
    status VARCHAR(12) DEFAULT 'aberta',
    observacao VARCHAR(1000) NULL,
    notificado TINYINT DEFAULT 0,
    criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    resolvido_em DATETIME NULL,
    UNIQUE KEY uk_div_chave (chave),
    INDEX idx_div_status (status),
    INDEX idx_div_doc (documento, documento_id))`,

  `CREATE TABLE IF NOT EXISTS frete_config (
    chave VARCHAR(60) PRIMARY KEY,
    valor TEXT NULL,
    atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)`
]

const COLUNAS_NOVAS = [
  'ALTER TABLE frete_faturas ADD COLUMN referencia VARCHAR(160) NULL',
  'ALTER TABLE frete_faturas ADD COLUMN cambio_fatura DECIMAL(12,6) NULL',
  'ALTER TABLE frete_faturas ADD COLUMN cambio_ptax DECIMAL(12,6) NULL',
  'ALTER TABLE frete_faturas ADD COLUMN cambio_data DATE NULL',
  "ALTER TABLE frete_taxas_permitidas ADD COLUMN moeda CHAR(3) DEFAULT 'BRL'"
]

async function prepararFretes() {
  for (const sql of TABELAS) await banco.query(sql)
  for (const sql of COLUNAS_NOVAS) {
    try {
      await banco.query(sql)
    } catch (e) {
      if (e.errno !== 1060 && e.code !== 'ER_DUP_FIELDNAME') throw e
    }
  }
}

async function lerConfig(chave) {
  const [[r]] = await banco.query('SELECT valor FROM frete_config WHERE chave = ?', [chave])
  return r ? r.valor : null
}

async function gravarConfig(chave, valor) {
  await banco.query(
    'INSERT INTO frete_config (chave, valor) VALUES (?, ?) ON DUPLICATE KEY UPDATE valor = VALUES(valor)',
    [chave, valor == null ? null : String(valor)]
  )
}

module.exports = { prepararFretes, lerConfig, gravarConfig }
