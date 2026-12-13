// Vercel Serverless Function: gera o Pix da doação.
// Variável de ambiente (Vercel > Settings > Environment Variables):
//   CROWNBOT_CHAVE = sua chave de API do Crownbot (cbk_...). NUNCA coloque no index.html.
// Opcional (só usado se CROWNBOT_CHAVE não existir – Pix direto na sua chave):
//   PIX_KEY, PIX_NAME, PIX_CITY
const QRCode = require('qrcode');
const crypto = require('crypto');

const MIN = 2, MAX = 100; // limites do Pix no Crownbot (R$ 2,00 a R$ 100,00)

const f = (id, v) => id + String(v.length).padStart(2, '0') + v;
const clean = (s, n) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^A-Za-z0-9 ]/g, '').toUpperCase().slice(0, n);
function crc16(str) {
  let crc = 0xFFFF;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
function pixDireto(amount) {
  const { PIX_KEY, PIX_NAME, PIX_CITY } = process.env;
  if (!PIX_KEY || !PIX_NAME || !PIX_CITY) return null;
  const body = f('00', '01') + f('26', f('00', 'br.gov.bcb.pix') + f('01', PIX_KEY)) +
    f('52', '0000') + f('53', '986') + f('54', amount.toFixed(2)) + f('58', 'BR') +
    f('59', clean(PIX_NAME, 25)) + f('60', clean(PIX_CITY, 15)) + f('62', f('05', '***')) + '6304';
  return body + crc16(body);
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
  const amount = Number((req.body || {}).amount);
  if (!isFinite(amount) || amount < MIN || amount > MAX)
    return res.status(400).json({ error: `Valor deve ser de R$ ${MIN},00 a R$ ${MAX},00` });

  try {
    let payload;
    const chave = process.env.CROWNBOT_CHAVE;
    if (chave) {
      const id = crypto.randomUUID();
      const r = await fetch('https://www.crownbot.com.br/api/v1/pix', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${chave}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `doacao-${id}`,
        },
        body: JSON.stringify({
          valor_centavos: Math.round(amount * 100),
          descricao: 'Doacao para a Nina',
          referencia: `doacao-${id}`,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { console.error('Crownbot erro:', r.status, d.error, d.mensagem, d.campo); const e = new Error('crownbot'); e.detalhe = `Crownbot ${r.status}: ${d.error || 'erro'}${d.campo ? ' (' + d.campo + ')' : ''}`; throw e; }
      payload = d.pix && d.pix.copia_e_cola;
      if (!payload) { console.error('Resposta sem copia_e_cola', JSON.stringify(d).slice(0, 300)); const e = new Error('sem_codigo'); e.detalhe = 'Crownbot respondeu sem o código copia e cola'; throw e; }
    } else {
      payload = pixDireto(amount);
      if (!payload) return res.status(500).json({ error: 'Servidor não configurado' });
    }
    // QR gerado a partir do copia e cola (funciona independente do formato que a API devolve)
    const qr = await QRCode.toDataURL(payload, { margin: 1, width: 320 });
    res.status(200).json({ payload, qr });
  } catch (e) {
    console.error('pix falhou:', e && e.message);
    res.status(502).json({ error: 'Falha ao gerar o Pix', detalhe: (e && e.detalhe) || (e && e.message) || '' });
  }
};
