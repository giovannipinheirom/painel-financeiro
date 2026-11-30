// Senhas dos clientes (setor fiscal, só o consultor): o texto do .txt de cada empresa, guardado criptografado.
// A empresa é identificada pelo CNPJ (só os números) ou, sem CNPJ, pelo nome.
// GET                lista das empresas que têm senhas (sem o conteúdo)
// GET ?chave=X       o texto de uma empresa
// PUT {chave, empresa, texto, arquivo}   salva (substitui)
// DELETE ?chave=X    apaga
import crypto from 'node:crypto';
import { rota, db, exigirAdmin, corpo, texto, HttpError } from './_lib.js';

const CHAVE_OK = /^(c:\d{11,14}|n:[a-z0-9 ]{2,120})$/;
// chave de criptografia: SENHAS_CHAVE, se existir; senão derivada do SESSION_SECRET
function segredo() {
  const base = process.env.SENHAS_CHAVE || process.env.SESSION_SECRET || '';
  if (!base) throw new HttpError(500, 'Defina SESSION_SECRET nas variáveis de ambiente.');
  return crypto.createHash('sha256').update('senhas-fiscal:' + base).digest();
}
function cifrar(txt) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', segredo(), iv);
  const dados = Buffer.concat([c.update(txt, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), dados]).toString('base64');
}
function decifrar(b64) {
  const b = Buffer.from(b64, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', segredo(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  try { return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); }
  catch { throw new HttpError(500, 'Não consegui abrir as senhas (a chave de criptografia mudou?).'); }
}

export default rota(async (req, res) => {
  exigirAdmin(req);
  const sql = await db();
  const chave = String(req.query.chave || '');

  if (req.method === 'GET') {
    if (!chave) {
      const rs = await sql`select chave, atualizado_em from fiscal_senhas`;
      return res.json(rs.map(r => r.chave));
    }
    if (!CHAVE_OK.test(chave)) throw new HttpError(400, 'Empresa inválida.');
    const [r] = await sql`select empresa, arquivo, cifrado, atualizado_em from fiscal_senhas where chave = ${chave}`;
    if (!r) return res.json({ chave, texto: '', empresa: '', arquivo: '', atualizadoEm: null });
    return res.json({ chave, texto: decifrar(r.cifrado), empresa: r.empresa, arquivo: r.arquivo, atualizadoEm: r.atualizado_em });
  }
  if (req.method === 'PUT') {
    const b = corpo(req);
    if (!CHAVE_OK.test(b.chave || '')) throw new HttpError(400, 'Empresa inválida.');
    const t = String(b.texto || '').replace(/\r\n/g, '\n').slice(0, 100000);
    if (!t.trim()) { await sql`delete from fiscal_senhas where chave = ${b.chave}`; return res.json({ ok: true, vazio: true }); }
    const [r] = await sql`insert into fiscal_senhas (chave, empresa, arquivo, cifrado) values (${b.chave}, ${texto(b.empresa, 160)}, ${texto(b.arquivo, 160)}, ${cifrar(t)})
                          on conflict (chave) do update set empresa = excluded.empresa, arquivo = excluded.arquivo, cifrado = excluded.cifrado, atualizado_em = now()
                          returning atualizado_em`;
    return res.json({ ok: true, atualizadoEm: r.atualizado_em });
  }
  if (req.method === 'DELETE') {
    if (!CHAVE_OK.test(chave)) throw new HttpError(400, 'Empresa inválida.');
    await sql`delete from fiscal_senhas where chave = ${chave}`;
    return res.json({ ok: true });
  }
  throw new HttpError(405, 'Método não permitido.');
});
