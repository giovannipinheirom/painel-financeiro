// Setor fiscal (só o consultor): planilhas de parcelamentos, fechamento fiscal e obrigações acessórias.
// A planilha é lida no navegador; aqui fica só o conteúdo das abas (JSON), com histórico por tipo.
// Depois de importada, a versão atual pode ser editada direto no site (status, responsáveis, empresas, meses).
// GET                 resumo da versão atual de cada tipo
// GET ?tipo=X         versão atual do tipo (com os dados) + histórico
// GET ?id=Y           uma versão específica (com os dados)
// GET ?log=X          últimas alterações feitas no site no tipo X
// POST {tipo, arquivo, resumo, dados}   envia uma versão nova (vira a atual)
// PATCH {id, ops:[…], resumo}           edita a versão atual (todas as operações ou nenhuma)
// DELETE ?id=Y        apaga uma versão
import { rota, db, exigirAdmin, corpo, novoId, texto, ID_OK, HttpError } from './_lib.js';

const TIPOS = ['parcelamento', 'fechamento', 'obrigacoes', 'iss'];
const MANTER = 20;     // versões guardadas por tipo
const MANTER_LOG = 3000; // alterações guardadas por tipo

const resumoDe = r => r ? { id: r.id, tipo: r.tipo, arquivo: r.arquivo, enviadoEm: r.enviado_em, editadoEm: r.editado_em || null, resumo: r.resumo } : null;

function validarDados(d) {
  if (!d || !Array.isArray(d.abas) || !d.abas.length) throw new HttpError(400, 'A planilha precisa ter pelo menos uma aba.');
  if (d.abas.length > 40) throw new HttpError(400, 'Limite de 40 abas. Exclua uma aba antiga antes de criar outra.');
  for (const a of d.abas) {
    if (!a || typeof a.nome !== 'string' || !Array.isArray(a.cab) || !Array.isArray(a.linhas)) throw new HttpError(400, 'Formato de planilha inválido.');
    if (a.cab.length > 120 || a.linhas.length > 6000) throw new HttpError(400, `A aba "${a.nome}" é grande demais.`);
  }
}

// ---------- edição ----------
const cel = v => texto(v, 2000);
const linhaOk = (l, n) => Array.isArray(l) && l.length <= 200 ? Array.from({ length: n }, (_, i) => cel(l[i])) : null;
const mesma = (a, b) => JSON.stringify((a || []).map(v => v ?? '')) === JSON.stringify((b || []).map(v => v ?? ''));
const MUDOU = 'Essa linha foi alterada em outro lugar enquanto você editava. Recarreguei a planilha: confira e tente de novo.';

function acharAba(d, nome) {
  const a = d.abas.find(x => x.nome === nome);
  if (!a) throw new HttpError(409, `A aba "${nome}" não existe mais. Recarregue a página.`);
  return a;
}
function idx(v, max) { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n >= max) throw new HttpError(409, MUDOU); return n; }

// aplica uma operação nos dados e devolve o que vai para o registro de alterações
function aplicar(d, o) {
  const t = o && o.t;
  if (t === 'cel') { // muda uma célula
    const a = acharAba(d, o.a), r = idx(o.r, a.linhas.length), c = idx(o.c, a.cab.length), l = a.linhas[r];
    if (!mesma(l, o.antes)) throw new HttpError(409, MUDOU);
    while (l.length < a.cab.length) l.push('');
    const de = l[c] || '', para = cel(o.para);
    l[c] = para;
    return { aba: a.nome, de, para };
  }
  if (t === 'lin+') { // empresa nova
    const a = acharAba(d, o.a), l = linhaOk(o.linha, a.cab.length);
    if (!l || !l.some(Boolean)) throw new HttpError(400, 'Preencha pelo menos o nome da empresa.');
    const pos = Number.isInteger(o.pos) && o.pos >= 0 && o.pos <= a.linhas.length ? o.pos : a.linhas.length;
    a.linhas.splice(pos, 0, l);
    return { aba: a.nome, de: '', para: l.filter(Boolean).slice(0, 3).join(' · ') };
  }
  if (t === 'lin-') { // remove empresa
    const a = acharAba(d, o.a), r = idx(o.r, a.linhas.length);
    if (!mesma(a.linhas[r], o.antes)) throw new HttpError(409, MUDOU);
    const [l] = a.linhas.splice(r, 1);
    return { aba: a.nome, de: l.filter(Boolean).slice(0, 3).join(' · '), para: '' };
  }
  if (t === 'venc') { // guias de ISS: dia de vencimento de cada município (vale para a planilha toda)
    const m = o.mapa && typeof o.mapa === 'object' && !Array.isArray(o.mapa) ? o.mapa : {}, out = {};
    for (const k of Object.keys(m).slice(0, 1000)) { const dia = Number(m[k]); if (Number.isInteger(dia) && dia >= 1 && dia <= 31) out[texto(k, 120)] = dia; }
    d.venc = out; d.vencUtil = !!o.util;
    return { aba: '', de: '', para: `${Object.keys(out).length} município(s)` };
  }
  if (t === 'ord') { // classifica as linhas (como o Classificar do Excel): recebe a nova ordem das linhas
    const a = acharAba(d, o.a), n = a.linhas.length, ord = o.ordem;
    if (!Array.isArray(ord) || ord.length !== n || new Set(ord).size !== n || ord.some(i => !Number.isInteger(i) || i < 0 || i >= n)) throw new HttpError(409, MUDOU);
    a.linhas = ord.map(i => a.linhas[i]);
    return { aba: a.nome, de: '', para: texto(o.col, 120) };
  }
  if (t === 'cab') { // renomeia coluna
    const a = acharAba(d, o.a), c = idx(o.c, a.cab.length), para = texto(o.para, 120);
    if (a.cab[c] !== o.de) throw new HttpError(409, MUDOU);
    if (!para) throw new HttpError(400, 'Dê um nome para a coluna.');
    a.cab[c] = para;
    return { aba: a.nome, de: o.de, para };
  }
  if (t === 'col+') { // coluna nova (ex.: uma declaração a mais)
    const a = acharAba(d, o.a), nome = texto(o.nome, 120);
    if (!nome) throw new HttpError(400, 'Dê um nome para a coluna.');
    if (a.cab.length >= 120) throw new HttpError(400, 'Limite de 120 colunas.');
    const pos = Number.isInteger(o.pos) && o.pos >= 0 && o.pos <= a.cab.length ? o.pos : a.cab.length;
    a.cab.splice(pos, 0, nome);
    a.linhas.forEach(l => { while (l.length < pos) l.push(''); l.splice(pos, 0, ''); });
    return { aba: a.nome, de: '', para: nome };
  }
  if (t === 'col-') { // apaga coluna
    const a = acharAba(d, o.a), c = idx(o.c, a.cab.length);
    if (a.cab[c] !== o.de) throw new HttpError(409, MUDOU);
    if (a.cab.length < 2) throw new HttpError(400, 'A aba precisa ter pelo menos uma coluna.');
    a.cab.splice(c, 1); a.linhas.forEach(l => l.splice(c, 1));
    return { aba: a.nome, de: o.de, para: '' };
  }
  if (t === 'aba+') { // aba nova (ex.: mês seguinte)
    const nome = texto(o.a, 60);
    if (!nome) throw new HttpError(400, 'Dê um nome para a aba.');
    if (d.abas.some(x => x.nome === nome)) throw new HttpError(400, `Já existe uma aba chamada "${nome}".`);
    const cab = Array.isArray(o.cab) ? o.cab.slice(0, 120).map(h => texto(h, 120)) : [];
    if (!cab.length) throw new HttpError(400, 'A aba precisa ter colunas.');
    const linhas = (Array.isArray(o.linhas) ? o.linhas : []).slice(0, 6000).map(l => linhaOk(l, cab.length)).filter(Boolean);
    const titulo = (Array.isArray(o.titulo) ? o.titulo : []).slice(0, 3).map(x => texto(x, 200)).filter(Boolean);
    d.abas.push({ nome, titulo, cab, linhas });
    return { aba: nome, de: '', para: `${linhas.length} linha(s)` };
  }
  if (t === 'tit') { // título da aba (as linhas de cima, ex.: "GUIAS DE ISS - NOVEMBRO 2026")
    const a = acharAba(d, o.a), de = a.titulo.join(' · ');
    a.titulo = (Array.isArray(o.titulo) ? o.titulo : []).slice(0, 3).map(x => texto(x, 200)).filter(Boolean);
    return { aba: a.nome, de, para: a.titulo.join(' · ') };
  }
  if (t === 'aba~') { // renomeia aba
    const a = acharAba(d, o.a), para = texto(o.para, 60);
    if (!para) throw new HttpError(400, 'Dê um nome para a aba.');
    if (para !== a.nome && d.abas.some(x => x.nome === para)) throw new HttpError(400, `Já existe uma aba chamada "${para}".`);
    const de = a.nome; a.nome = para;
    return { aba: para, de, para };
  }
  if (t === 'aba-') { // exclui aba
    const a = acharAba(d, o.a);
    if (d.abas.length < 2) throw new HttpError(400, 'A planilha precisa ter pelo menos uma aba.');
    d.abas.splice(d.abas.indexOf(a), 1);
    return { aba: a.nome, de: `${a.linhas.length} linha(s)`, para: '' };
  }
  throw new HttpError(400, 'Operação inválida.');
}

export default rota(async (req, res) => {
  exigirAdmin(req);
  const sql = await db();
  const { tipo, id, log } = req.query;

  if (req.method === 'GET') {
    if (log) {
      if (!TIPOS.includes(log)) throw new HttpError(400, 'Tipo inválido.');
      const rs = await sql`select em, aba, op, rotulo, de, para from fiscal_edicoes where tipo = ${log} order by em desc limit 300`;
      return res.json(rs);
    }
    if (id) {
      if (!ID_OK.test(id)) throw new HttpError(400, 'Versão inválida.');
      const [r] = await sql`select * from fiscal_planilhas where id = ${id}`;
      if (!r) throw new HttpError(404, 'Versão não encontrada.');
      return res.json({ ...resumoDe(r), dados: r.dados });
    }
    if (tipo) {
      if (!TIPOS.includes(tipo)) throw new HttpError(400, 'Tipo inválido.');
      const hist = await sql`select id, tipo, arquivo, enviado_em, editado_em, resumo from fiscal_planilhas where tipo = ${tipo} order by enviado_em desc limit ${MANTER}`;
      let atual = null;
      if (hist.length) { const [r] = await sql`select dados from fiscal_planilhas where id = ${hist[0].id}`; atual = { ...resumoDe(hist[0]), dados: r.dados }; }
      return res.json({ tipo, atual, historico: hist.map(resumoDe) });
    }
    const rs = await sql`select distinct on (tipo) id, tipo, arquivo, enviado_em, editado_em, resumo from fiscal_planilhas order by tipo, enviado_em desc`;
    return res.json(Object.fromEntries(TIPOS.map(t => [t, resumoDe(rs.find(r => r.tipo === t))])));
  }

  if (req.method === 'POST') {
    const b = corpo(req);
    if (!TIPOS.includes(b.tipo)) throw new HttpError(400, 'Tipo inválido.');
    validarDados(b.dados);
    const r = { id: novoId(), tipo: b.tipo, arquivo: texto(b.arquivo, 160) || 'planilha', resumo: b.resumo && typeof b.resumo === 'object' ? b.resumo : {} };
    const [novo] = await sql`insert into fiscal_planilhas (id, tipo, arquivo, resumo, dados)
                             values (${r.id}, ${r.tipo}, ${r.arquivo}, ${sql.json(r.resumo)}, ${sql.json(b.dados)})
                             returning id, tipo, arquivo, enviado_em, editado_em, resumo`;
    await sql`delete from fiscal_planilhas where tipo = ${r.tipo} and id not in (
                select id from fiscal_planilhas where tipo = ${r.tipo} order by enviado_em desc limit ${MANTER})`;
    return res.json(resumoDe(novo));
  }

  if (req.method === 'PATCH') {
    const b = corpo(req);
    if (!ID_OK.test(b.id || '')) throw new HttpError(400, 'Versão inválida.');
    const ops = Array.isArray(b.ops) ? b.ops : [];
    if (!ops.length) throw new HttpError(400, 'Nada para salvar.');
    if (ops.length > 3000) throw new HttpError(400, 'Muitas células de uma vez (máx. 3.000). Selecione menos.');
    const resumo = b.resumo && typeof b.resumo === 'object' ? b.resumo : null;
    const salvo = await sql.begin(async tx => {
      const [r] = await tx`select id, tipo, dados from fiscal_planilhas where id = ${b.id} for update`;
      if (!r) throw new HttpError(409, 'Essa versão foi apagada. Recarregue a página.');
      const [ult] = await tx`select id from fiscal_planilhas where tipo = ${r.tipo} order by enviado_em desc limit 1`;
      if (ult.id !== r.id) throw new HttpError(409, 'Só a versão atual pode ser editada. Recarreguei a planilha.');
      const d = r.dados, regs = [];
      for (const o of ops) regs.push({ ...aplicar(d, o), op: o.t, rotulo: texto(o.rot, 200) });
      validarDados(d);
      const [novo] = await tx`update fiscal_planilhas set dados = ${tx.json(d)}, editado_em = now()${resumo ? tx`, resumo = ${tx.json(resumo)}` : tx``}
                               where id = ${r.id} returning id, tipo, arquivo, enviado_em, editado_em, resumo`;
      for (const g of regs)
        await tx`insert into fiscal_edicoes (id, tipo, versao_id, aba, op, rotulo, de, para)
                 values (${novoId()}, ${r.tipo}, ${r.id}, ${texto(g.aba, 60)}, ${g.op}, ${g.rotulo}, ${texto(g.de, 300)}, ${texto(g.para, 300)})`;
      await tx`delete from fiscal_edicoes where tipo = ${r.tipo} and id in (
                 select id from fiscal_edicoes where tipo = ${r.tipo} order by em desc offset ${MANTER_LOG})`;
      return novo;
    });
    return res.json(resumoDe(salvo));
  }

  if (req.method === 'DELETE') {
    if (!ID_OK.test(id || '')) throw new HttpError(400, 'Versão inválida.');
    await sql`delete from fiscal_planilhas where id = ${id}`;
    return res.json({ ok: true });
  }
  throw new HttpError(405, 'Método não permitido.');
});
