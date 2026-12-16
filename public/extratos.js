/* =====================================================================
   PAINEL A PARTIR DOS EXTRATOS BANCÁRIOS (área do consultor)
   1) lê os arquivos que o banco gera (BB, Sicredi, Stone, Cora)
   2) classifica cada lançamento com as REGRAS (palavra-chave → classificação) e o DEPARA
      (classificação → linha da DRE), do mesmo jeito que as planilhas de conciliação
   3) monta o mesmo modelo de painel que a planilha gera e publica
   ===================================================================== */
const EXT_BANCOS = { bb:'BB', sicredi:'Sicredi', stone:'Stone', cora:'Cora', inter:'Inter', itau:'Itaú', paypal:'PayPal', cartao_itau:'Cartão Itaú' };
const extNomeBanco = b => EXT_BANCOS[b] || b;
const extLimpa = s => String(s ?? '').replace(/\s+/g, ' ').trim();
function extNum(v){
  if(typeof v==='number') return v;
  let t = String(v ?? '').replace(/[R$\s]/g,''); if(!t) return NaN;
  let neg = false; if(/^\(.*\)$/.test(t)){ neg = true; t = t.slice(1,-1); }
  if(t.includes(',') && t.includes('.')) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g,'').replace(',','.') : t.replace(/,/g,'');
  else if(t.includes(',')) t = t.replace(',','.');
  else if(/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g,'');
  const n = Number(t); return neg ? -n : n;
}
const extSerial = n => new Date(Date.UTC(1899,11,30) + Math.round(n)*864e5).toISOString().slice(0,10);
function extData(v){
  if(v == null || v === '') return null;
  if(typeof v === 'number') return v > 20000 && v < 80000 ? extSerial(v) : null;
  if(v instanceof Date && !isNaN(v)) return isoDe(v);
  const m = String(v).match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); if(!m) return null;
  const a = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  const r = `${a}-${String(m[2]).padStart(2,'0')}-${String(m[1]).padStart(2,'0')}`;
  const t = new Date(r+'T12:00:00Z'); return isNaN(t) || t.toISOString().slice(0,10) !== r ? null : r;
}
const extDiaAntes = iso => new Date(Date.parse(iso+'T12:00:00Z') - 864e5).toISOString().slice(0,10);
const extFimMes = (ano, m) => isoDe(new Date(ano, m, 0));   // m = 1..12
const extDataBR = iso => iso ? iso.split('-').reverse().join('/') : '';

// chave de cada lançamento: banco + data + valor + nº da ocorrência desse valor no dia.
// Não usa o texto: assim pequenas edições feitas à mão na planilha não viram lançamento repetido.
function extChaves(banco, itens){
  const cont = {};
  for(const i of itens){
    i.b = banco; i.p = i.p.map(extLimpa).join(' | ');
    const base = `${banco}|${i.d}|${Number(i.v).toFixed(2)}`;
    i.c = base + '#' + (cont[base] = (cont[base]||0) + 1);
  }
  return itens;
}

/* ---------- leitura dos arquivos dos bancos ---------- */
function extCsv(txt){
  const linhas = txt.replace(/^﻿/,'').split(/\r?\n/).filter(l=>l.trim()!=='');
  const sep = (linhas[0].match(/;/g)||[]).length > (linhas[0].match(/,/g)||[]).length ? ';' : ',';
  return linhas.map(l=>{ const out=[]; let cur='', q=false;
    for(let k=0;k<l.length;k++){ const ch=l[k];
      if(q){ if(ch==='"'){ if(l[k+1]==='"'){ cur+='"'; k++; } else q=false; } else cur+=ch; }
      else if(ch==='"') q=true; else if(ch===sep){ out.push(cur); cur=''; } else cur+=ch; }
    out.push(cur); return out; });
}
async function extTexto(file){
  const buf = await file.arrayBuffer();
  const u = new TextDecoder('utf-8').decode(buf);
  return u.includes('�') ? new TextDecoder('windows-1252').decode(buf) : u;
}
// acha a linha de cabeçalho que tem todas as colunas pedidas
function extCabecalho(g, ...cols){
  for(let r=0; r<Math.min(g.length,30); r++){ const H=(g[r]||[]).map(norm); if(cols.every(c=>H.some(h=>h===c || h.startsWith(c)))) return { r, H, i:c=>H.findIndex(h=>h===c), ini:c=>H.findIndex(h=>h.startsWith(c)) }; }
  return null;
}
const EXT_LEITORES = {
  bb(g){ const h = extCabecalho(g,'data','historico','valor','inf','detalhamento'); if(!h) return null;
    const iD=h.i('data'), iH=h.i('historico'), iV=h.ini('valor'), iI=h.i('inf'), iDet=h.ini('detalhamento');
    const itens=[], saldos=[];
    for(const r of g.slice(h.r+1)){ const d=extData(r[iD]); if(!d) continue;
      const v = Math.abs(extNum(r[iV])) * (String(r[iI]||'').trim().toUpperCase()==='D' ? -1 : 1); if(isNaN(v)) continue;
      const nh = norm(r[iH]);
      if(nh==='saldo anterior' || nh==='s a l d o' || nh.startsWith('saldo do dia')){ saldos.push({conta:'bb', d, s:v}); continue; }
      itens.push({ d, p:[r[iH], r[iDet]], v }); }
    return { banco:'bb', itens, saldos };
  },
  stone(g){ const h = extCabecalho(g,'movimentacao','tipo','valor','saldo depois','data'); if(!h) return null;
    const iM=h.i('movimentacao'), iT=h.i('tipo'), iV=h.i('valor'), iS=h.i('saldo depois'), iD=h.i('data'), iSit=h.i('situacao'), iDe=h.i('destino'), iO=h.i('origem');
    const itens=[], ult={};
    for(const r of g.slice(h.r+1)){ const d=extData(r[iD]); if(!d) continue; const v=extNum(r[iV]); if(isNaN(v)) continue;
      // nome da outra parte: quem recebeu (saída) ou quem pagou (entrada)
      const desconhecido = x => !x || norm(x)==='desconhecido';
      const nome = norm(r[iM])==='debito' ? (desconhecido(r[iDe]) ? r[iO] : r[iDe]) : r[iO];
      itens.push({ d, p:[r[iT], r[iSit], nome], v });
      const s = extNum(r[iS]); if(!isNaN(s)) (ult[d] = ult[d] || []).push({ s, a: s - v }); }
    // saldo do fim do dia: o "saldo depois" que não é o "saldo antes" de nenhum outro lançamento do dia (vários no mesmo minuto)
    const fimDia = l => { const k = x => Math.round(x*100); const usados = new Map(); l.forEach(x=>usados.set(k(x.a), (usados.get(k(x.a))||0)+1));
      return (l.find(x=>{ const n = usados.get(k(x.s))||0; if(n){ usados.set(k(x.s), n-1); return false; } return true; }) || l[0]).s; };
    return { banco:'stone', itens, saldos:Object.entries(ult).map(([d,l])=>({ conta:'stone', d, s:fimDia(l) })) };
  },
  sicredi(g){ const h = extCabecalho(g,'data','descricao','documento','valor','saldo'); if(!h) return null;
    const iD=h.i('data'), iDs=h.i('descricao'), iV=h.ini('valor'), iS=h.ini('saldo');
    const itens=[], porDia={}; let anterior=null, k=h.r+1;
    for(; k<g.length; k++){ const r=g[k]||[];
      if(!r.some(x=>x!=null && String(x).trim()!=='')) break;                       // fim da seção principal
      if(norm(r[iDs])==='saldo anterior'){ anterior = extNum(r[iS]); continue; }
      const d=extData(r[iD]); if(!d) break; const v=extNum(r[iV]); if(isNaN(v)) continue;
      itens.push({ d, p:[r[iDs]], v }); const s=extNum(r[iS]); if(!isNaN(s)) porDia[d]=s; }
    const saldos = Object.entries(porDia).map(([d,s])=>({ conta:'sicredi', d, s }));
    if(anterior!=null && itens.length) saldos.push({ conta:'sicredi', d:extDiaAntes(itens[0].d), s:anterior });
    // depois da seção principal: posição da conta e das aplicações (a seção "Lançamentos futuros" é ignorada)
    let dt=null;
    for(; k<g.length; k++){ const r=g[k]||[]; const t=norm(r[0]);
      if(t.startsWith('lancamentos futuros')) break;
      const m=String(r[0]||'').match(/saldo da conta em (\d{2}\/\d{2}\/\d{4})/i); if(m) dt=extData(m[1]);
      if(dt && t.startsWith('saldo de investimentos')){ const s=extNum(r[2]); if(!isNaN(s)) saldos.push({ conta:'sicredi_aplic', d:dt, s }); } }
    return { banco:'sicredi', itens, saldos };
  },
  cora(g){ const h = extCabecalho(g,'data','transacao','identificacao','valor'); if(!h) return null;
    const iD=h.i('data'), iT=h.i('transacao'), iId=h.i('identificacao'), iV=h.i('valor');
    const itens=[];
    for(const r of g.slice(h.r+1)){ const d=extData(r[iD]); if(!d) continue; const v=extNum(r[iV]); if(isNaN(v)) continue;
      itens.push({ d, p:[r[iT], r[iId]], v }); }
    return { banco:'cora', itens, saldos:[] };
  },
  // Itaú (internet banking, "Lançamentos"): Data · Lançamento · Razão Social · CPF/CNPJ · Valor (R$) · Saldo (R$)
  itau(g){ const h = extCabecalho(g,'data','lancamento','razao social','valor'); if(!h) return null;
    const iD=h.i('data'), iL=h.i('lancamento'), iR=h.i('razao social'), iV=h.ini('valor'), iS=h.ini('saldo');
    const itens=[], porDia={};
    for(const r of g.slice(h.r+1)){ const d=extData(r[iD]); if(!d) continue;
      const nl = norm(r[iL]), s = iS>=0 ? extNum(r[iS]) : NaN;
      if(nl.startsWith('saldo')){ const sv = !isNaN(s) ? s : extNum(r[iV]); if(!isNaN(sv)) porDia[d] = sv; continue; }   // SALDO ANTERIOR / SALDO DO DIA
      const v=extNum(r[iV]); if(isNaN(v)) continue;
      itens.push({ d, p:[r[iL], r[iR]], v });
      if(!isNaN(s)) porDia[d] = s; }
    return { banco:'itau', itens, saldos:Object.entries(porDia).map(([d,s])=>({ conta:'itau', d, s })) };
  },
};
async function extLerArquivo(file){
  let g;
  if(/\.(csv|txt)$/i.test(file.name)) g = extCsv(await extTexto(file));
  else { await carregarXLSX(); const wb = XLSX.read(await file.arrayBuffer(), {type:'array', raw:true});
    g = XLSX.utils.sheet_to_json(corrigirRef(wb.Sheets[wb.SheetNames[0]]), {header:1, raw:true, defval:null}); }
  for(const ler of Object.values(EXT_LEITORES)){ const r = ler(g); if(r && r.itens.length){ extChaves(r.banco, r.itens); return r; } }
  throw new Error(`Não reconheci o banco do arquivo "${file.name}". Por enquanto leio extratos do BB, Sicredi, Stone, Cora e Itaú.`);
}

/* ---------- classificação (mesma lógica das planilhas) ---------- */
// Excel SEARCH: não diferencia maiúsculas, * = qualquer texto, ? = um caractere; vale a 1ª regra de cima para baixo
const EXT_RX = new Map();
function extPadrao(p){ let r = EXT_RX.get(p);
  // espaços repetidos não importam (o texto do lançamento é guardado com espaços simples; algumas regras foram copiadas com espaço duplo)
  if(!r){ r = new RegExp(String(p).replace(/\s+/g,' ').split('').map(ch => ch==='*' ? '[\\s\\S]*' : ch==='?' ? '[\\s\\S]' : ch.replace(/[.+^${}()|[\]\\]/g,'\\$&')).join(''), 'i'); EXT_RX.set(p, r); }
  return r; }
const extTextoRegra = l => l.p + ' | ' + (l.v < 0 ? 'SAÍDA' : 'ENTRADA');
function extRegraQuePega(l, regras){ const t = extTextoRegra(l); for(const r of regras) if(extPadrao(r.p).test(t)) return r; return null; }
function extPelaRegra(l, regras){ const r = extRegraQuePega(l, regras); return r ? r.c : null; }
const extChaveClasse = c => extLimpa(c).toUpperCase();

/* ---------- importar a planilha de conciliação (regras, de-para, histórico, saldos, faturamento) ---------- */
function extBancoDaAba(nome){ const n = norm(nome);
  if(/\bbb\b|banco do brasil/.test(n)) return 'bb'; if(/sicred/.test(n)) return 'sicredi'; if(/stone/.test(n)) return 'stone'; if(/\bcora\b/.test(n)) return 'cora';
  if(/\binter\b/.test(n)) return 'inter'; if(/cart/.test(n) && /itau/.test(n)) return 'cartao_itau'; if(/itau/.test(n)) return 'itau'; if(/paypal/.test(n)) return 'paypal';
  return n.replace(/^extrato /,'').replace(/[^a-z0-9]+/g,'_').slice(0,20) || null; }
function extLerPlanilha(wb){
  const out = { regras:[], depara:[], itens:[], saldos:[], meses:[], abas:[] };
  const gRegras = sheetGrid(wb,'REGRAS'); if(!gRegras) throw new Error('A planilha não tem a aba REGRAS.');
  const col = L => XLSX.utils.decode_col(L);
  for(const nome of wb.SheetNames){
    const ws = wb.Sheets[nome]; if(!ws || !ws['!ref']) continue;
    const rg = XLSX.utils.decode_range(ws['!ref']); let info = null;
    for(let R=rg.s.r; R<=Math.min(rg.e.r, rg.s.r+8) && !info; R++) for(let C=rg.s.c; C<=Math.min(rg.e.c,40); C++){
      const c = ws[XLSX.utils.encode_cell({r:R,c:C})]; if(c && c.f && /SEARCH\(REGRAS!/i.test(c.f)){ info={R,C,f:c.f}; break; } }
    if(!info) continue;
    const f = info.f, banco = extBancoDaAba(nome); if(!banco) continue;
    const mPad = f.match(/SEARCH\(REGRAS!\$?([A-Z]+)\$?\d+/i), mIdx = f.match(/INDEX\(REGRAS!\$?([A-Z]+)\$?\d+:\$?([A-Z]+)\$?\d+/i);
    if(!mPad || !mIdx) continue;
    const cPad = col(mPad[1]), cCls = col(mIdx[1]!==mIdx[2] ? mIdx[2] : mIdx[1]);
    const ini = f.indexOf(',', f.search(/SEARCH\(REGRAS!/i)); let fim = f.indexOf('IF(N(', ini); const fim2 = f.indexOf('))*', ini);
    if(fim < 0 || (fim2 >= 0 && fim2 < fim)) fim = fim2;
    const partes = [...f.slice(ini, fim).matchAll(/\$?([A-Z]{1,2})\$?\d+/g)].map(m=>col(m[1]));
    const mVal = f.match(/N\(\$?([A-Z]+)\$?\d+\)/i), mMan = f.match(/IF\(\$?([A-Z]+)\$?\d+<>""/i);
    const g = XLSX.utils.sheet_to_json(ws, {header:1, raw:true, defval:null, range:0});
    const off = rg.s.c;   // sheet_to_json começa na 1ª coluna usada
    const cab = (g[info.R-1-rg.s.r] || []).map(norm);
    let cVal = mVal ? col(mVal[1]) : cab.findIndex(h=>h.startsWith('valor')) + off;
    let cData = cab.findIndex(h=>h.startsWith('data')); cData = cData >= 0 ? cData + off : off;
    const cMan = mMan ? col(mMan[1]) : -1;
    const itens = [];
    for(let R=info.R-rg.s.r; R<g.length; R++){ const r = g[R]||[]; const d = extData(r[cData-off]); if(!d) continue;
      const v = extNum(r[cVal-off]); if(isNaN(v)) continue;
      const man = cMan>=0 ? extLimpa(r[cMan-off]) : '';
      const cached = ws[XLSX.utils.encode_cell({r:R+rg.s.r, c:info.C})];
      // classificação digitada por cima da fórmula vale como ajuste manual (é ela que entra na DRE da planilha)
      const digitada = cached && !cached.f && cached.v != null ? extLimpa(cached.v) : '';
      itens.push({ d, p:partes.map(c=>r[c-off] ?? ''), v, m: digitada || man || null, ref: cached ? extLimpa(cached.v) : null }); }
    extChaves(banco, itens);
    out.itens.push(...itens);
    gRegras.forEach((r,k)=>{ if(k < 3) return; const p = r[cPad], c = r[cCls];
      if(p != null && String(p).trim() && c != null && String(c).trim()) out.regras.push({ b:banco, o:k, p:String(p).trim(), c:extLimpa(c) }); });
    out.abas.push({ nome, banco, linhas:itens.length });
  }
  if(!out.abas.length) throw new Error('Não achei abas de extrato com a fórmula de classificação (SEARCH nas REGRAS).');
  // de-para: classificação → linha da DRE
  const gDp = sheetGrid(wb,'DEPARA') || [];
  gDp.forEach((r,k)=>{ if(!k) return; const c=extLimpa(r[0]), d=extLimpa(r[1]); if(c && d) out.depara.push({ c, k:d }); });
  // histórico de saldos (fim de cada mês) e faturamento/rendimentos, para o painel continuar igual à planilha
  try{
    const ano = anoDaPlanilha(wb);
    const gBase = sheetGrid(wb,'Base Dash');
    const base = gBase ? parseBase(gBase) : baseGerencial(wb);
    const slot = { bb:'bb conta', sicredi:'sicredi conta', stone:'stone', cora:'cora' }, slotAp = { bb:'rende facil bb', sicredi:'aplicacao sicredi' };
    const nb = base.bancos || {}, bancosAbas = [...new Set(out.abas.map(a=>a.banco))];
    const quem = (chaveNb, natural) => nb[chaveNb] ? extBancoDaAba(nb[chaveNb]) : (gBase ? natural : bancosAbas[0]);
    const contas = [['bb conta','bb',quem('bb','bb')], ['sicredi conta','sic',quem('sic','sicredi')], ['stone','stone',quem('stone','stone')], ['cora','cora',quem('cora','cora')],
      ['rende facil bb','rende',quem('rende','bb')+'_aplic'], ['aplicacao sicredi','aplSic',quem('aplSic','sicredi')+'_aplic']];
    for(const [serie,, conta] of contas){ const s = base.series(serie); if(!s || !conta) continue;
      s.forEach((v,i)=>{ if(typeof v==='number') out.saldos.push({ conta, d:extFimMes(ano, i+1), s:v, o:'planilha' }); }); }
    const dre = parseDRE(sheetGrid(wb,'DRE FINANCEIRO') || sheetGrid(wb,'D.R.E Gerencial'));
    const fat = (dre.by('faturamento bruto')||{}).vals, rf = (dre.by('receita financeira')||{}).vals;
    for(let i=0;i<12;i++){ const f=fat?fat[i]:null, r=rf?rf[i]:null;
      if(f || r) out.meses.push({ mes:`${ano}-${String(i+1).padStart(2,'0')}`, f:f||null, r:r||null }); }
  }catch(e){ console.warn('saldos/meses da planilha:', e); }
  return out;
}

/* ---------- montar o painel a partir dos lançamentos ---------- */
const EXT_DESPESAS = ['despesas operacionais','despesas com pessoal','despesas administrativas','despesas comerciais','outras despesas'];
const EXT_ROTULO = { 'despesas operacionais':'Despesas Operacionais','despesas com pessoal':'Despesas com Pessoal','despesas administrativas':'Despesas Administrativas','despesas comerciais':'Despesas Comerciais','outras despesas':'Outras Despesas' };
const extEhAplic = cls => /aplica|resgat/i.test(cls || '');
function extProcessar(D){
  const regras = {}; for(const r of D.regras) (regras[r.b] = regras[r.b] || []).push(r);
  Object.values(regras).forEach(l=>l.sort((a,b)=>a.o-b.o));
  const dp = new Map(D.depara.map(x=>[extChaveClasse(x.c), x.k]));
  for(const l of D.lanc){ l.reg = l.m ? null : extRegraQuePega(l, regras[l.b]||[]); l.cls = l.m || (l.reg ? l.reg.c : null); l.cat = l.cls ? dp.get(extChaveClasse(l.cls)) : undefined; }
  const pend = D.lanc.filter(l=>!l.cls);
  const semCat = {}; for(const l of D.lanc) if(l.cls && l.cat===undefined){ const k=extChaveClasse(l.cls); (semCat[k] = semCat[k] || { classe:l.cls, n:0, total:0 }); semCat[k].n++; semCat[k].total += l.v; }
  return { regras, dp, pend, semCat:Object.values(semCat) };
}
function extMontarModelo(D){
  const P = extProcessar(D);
  if(!D.lanc.length) throw new Error('Ainda não há lançamentos importados.');
  const ultData = D.lanc.reduce((m,l)=>l.d>m?l.d:m, ''), ano = +ultData.slice(0,4), ultimo = +ultData.slice(5,7);
  const doAno = D.lanc.filter(l=>+l.d.slice(0,4)===ano);
  const z = () => Array(12).fill(0), mes = l => +l.d.slice(5,7) - 1;
  const cat = {}, kids = {}, extras = {};
  for(const l of doAno){ if(!l.cat) continue; const k = norm(l.cat); if(!k) continue;   // "//" fica fora da DRE
    (cat[k] = cat[k] || z())[mes(l)] += l.v;
    if(k==='despesas financeiras'){ const c = extChaveClasse(l.cls); (kids[c] = kids[c] || z())[mes(l)] += l.v; }
    if(!['receita bruta','deducoes impostos','deducoes','custos','despesas financeiras','distribuicao de dividendos','receitas nao operacionais','receita financeira',...EXT_DESPESAS].includes(k)) extras[k] = l.cat.replace(/^\(\s*[-−]\s*\)\s*/,''); }
  const C = k => cat[k] || z(), soma = (...a) => z().map((_,i)=>a.reduce((t,x)=>t+x[i],0));
  const meses = new Map(D.meses.map(x=>[x.m, x]));
  const fat = z().map((_,i)=>{ const x = meses.get(`${ano}-${String(i+1).padStart(2,'0')}`); return x && x.f ? x.f : 0; });
  const rf = soma(C('receita financeira'), z().map((_,i)=>{ const x = meses.get(`${ano}-${String(i+1).padStart(2,'0')}`); return x && x.r ? x.r : 0; }));
  const RB = C('receita bruta'), DED = soma(C('deducoes impostos'), C('deducoes')), CUS = C('custos'), MC = soma(RB, DED, CUS);
  const desp = EXT_DESPESAS.map(k=>[EXT_ROTULO[k], C(k)]).concat(Object.entries(extras).map(([k,r])=>[r, C(k)]));
  const FIN = C('despesas financeiras'), RO = soma(MC, ...desp.map(x=>x[1]), FIN), RNO = C('receitas nao operacionais');
  const RFIN = soma(RO, rf, RNO), DIV = C('distribuicao de dividendos'), RL = soma(RFIN, DIV);
  const linha = (r, v) => [r, ...v.map((x,i)=>i<ultimo ? Math.round(x*100)/100 : 0)];
  const grade = [['D.R.E', ...MESES], linha('Faturamento Bruto', fat), linha('Receita Bruta', RB), linha('Deduções (Impostos)', DED), linha('Custos', CUS),
    linha('(=) Margem de Contribuição', MC), ...desp.map(([r,v])=>linha(r,v)), linha('(-) Despesas Financeiras', FIN),
    ...Object.entries(kids).sort((a,b)=>a[1].reduce((t,x)=>t+x,0)-b[1].reduce((t,x)=>t+x,0)).map(([c,v])=>linha(c, v)),
    linha('(=) Resultado Operacional', RO), linha('Receita Financeira', rf), linha('Receitas Não Operacionais', RNO),
    linha('(=) Resultado Financeiro', RFIN), linha('(-) Distribuição de Dividendos', DIV), linha('Resultado Líquido', RL)];
  const dre = parseDRE(grade);

  // saldos: último saldo conhecido (extrato, planilha ou informado) + movimentos depois dele
  const movs = {};
  const add = (conta, d, v) => (movs[conta] = movs[conta] || []).push([d, v]);
  for(const l of D.lanc){ add(l.b, l.d, l.v); if(extEhAplic(l.cls)) add(l.b+'_aplic', l.d, -l.v); }
  const pref = {}; for(const [c, l] of Object.entries(movs)){ l.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0); let t=0; pref[c] = l.map(([d,v])=>[d, t+=v]); }
  const ate = (c, d) => { const l = pref[c]; if(!l || !l.length) return 0; let lo=0, hi=l.length-1, r=-1; while(lo<=hi){ const m=(lo+hi)>>1; if(l[m][0]<=d){ r=m; lo=m+1; } else hi=m-1; } return r<0 ? 0 : l[r][1]; };
  const pts = {}; for(const s of D.saldos) (pts[s.conta] = pts[s.conta] || []).push(s); Object.values(pts).forEach(l=>l.sort((a,b)=>a.d<b.d?-1:1));
  const saldoEm = (c, d) => { const l = pts[c] || [];
    let P = null; for(const x of l) if(x.d <= d) P = x;
    if(P) return P.s + ate(c, d) - ate(c, P.d);
    const Q = l.find(x=>x.d > d); if(Q) return Q.s - (ate(c, Q.d) - ate(c, d));
    return pref[c] ? ate(c, d) : null; };
  const serieSaldo = c => z().map((_,i)=> i<ultimo ? saldoEm(c, extFimMes(ano, i+1)) : null);
  // cada banco ocupa uma "vaga" do painel (BB, Sicredi, Stone, Cora); outros bancos usam vagas livres com o nome certo
  const bancos = [...new Set([...D.lanc.map(l=>l.b), ...D.saldos.map(s=>s.conta.replace(/_aplic$/,''))])];
  const vagas = { bb:null, sic:null, stone:null, cora:null }, natural = { bb:'bb', sicredi:'sic', stone:'stone', cora:'cora' }, nb = {};
  for(const b of bancos) if(natural[b] && !vagas[natural[b]]) vagas[natural[b]] = b;
  for(const b of bancos) if(!Object.values(vagas).includes(b)){ const v = Object.keys(vagas).find(k=>!vagas[k]); if(v){ vagas[v] = b; nb[v] = extNomeBanco(b); if(v==='bb') nb.rende = extNomeBanco(b); if(v==='sic') nb.aplSic = extNomeBanco(b); } }
  const S = {};
  if(vagas.bb){ S['bb conta'] = serieSaldo(vagas.bb); S['rende facil bb'] = pts[vagas.bb+'_aplic']||pref[vagas.bb+'_aplic'] ? serieSaldo(vagas.bb+'_aplic') : null; }
  if(vagas.sic){ S['sicredi conta'] = serieSaldo(vagas.sic); S['aplicacao sicredi'] = pts[vagas.sic+'_aplic']||pref[vagas.sic+'_aplic'] ? serieSaldo(vagas.sic+'_aplic') : null; }
  if(vagas.stone) S['stone'] = serieSaldo(vagas.stone);
  if(vagas.cora) S['cora'] = serieSaldo(vagas.cora);
  const aplic = z(), resg = z();
  for(const l of doAno) if(extEhAplic(l.cls)){ if(l.v < 0) aplic[mes(l)] += -l.v; else resg[mes(l)] += l.v; }
  S['aplicacoes totais'] = aplic; S['resgates totais'] = resg;
  const rendA = z().map((_,i)=>{ const x = meses.get(`${ano}-${String(i+1).padStart(2,'0')}`); return x && x.r ? x.r : 0; });
  if(S['aplicacao sicredi']) S['sicredi rendimento'] = rendA; else S['bb rendimento'] = rendA;
  // carteira de clientes (colada pelo consultor)
  const cart = {}, hoje = hojeISO();
  for(const x of D.carteira){ const nome = extNomeBanco(x.b), t = norm(x.c), a = cart[nome] = cart[nome] || [0,0,0];
    // "A receber"/"a vencer" = em aberto; "Recebido", "Pago", "Liquidado", "Baixado" = recebido; "Atrasado"/"Vencido" ou data passada = vencido
    const recebido = !/^a (receber|vencer)/.test(t) && /\b(recebid[oa]s?|pag[oa]s?|liquidad[oa]s?|baixad[oa]s?|compensad[oa]s?|quitad[oa]s?)\b/.test(t);
    const k = recebido ? 0 : (/vencid|atras/.test(t) || (x.venc && x.venc < hoje)) ? 2 : 1; a[k] += x.v; }
  const base = { series:k=>S[k]||null, scalar:(k)=> k==='ultimo mes com lancamentos' ? ultimo : k==='mes selecionado dash' ? ultimo : null, cart, bancos:nb };
  const modelo = modeloDeGrades(dre, base, ano, extDataBR(ultData));
  return { modelo, P, ano, ultimo, ultData };
}

/* =====================================================================
   TELA (caixa "Extratos bancários" na página da empresa)
   ===================================================================== */
const EXT_CATEGORIAS = ['Receita Bruta','Deduções (Impostos)','Custos','Despesas Operacionais','Despesas com Pessoal','Despesas Administrativas',
  'Despesas Comerciais','Outras Despesas','(-) Despesas Financeiras','Receitas Não Operacionais','(-) Distribuição de Dividendos','//'];
st.ext = null;
const extApi = (acao, opts={}) => api(`extratos?empresa=${st.emp.id}${acao?'&acao='+acao:''}`, opts);
async function carregarExtratos(){
  st.ext = null;
  if(!st.emp || !st.emp.extratos){ $('extBox').hidden = true; $('cartBox').hidden = true; $('consBox').hidden = true; $('fatBox').hidden = true; return; }
  $('extBox').hidden = false; $('cartBox').hidden = false; $('consBox').hidden = false; $('fatBox').hidden = false;
  try{ const d = await extApi(''); st.ext = { D:{ lanc:d.lanc, regras:d.regras, depara:d.depara, saldos:d.saldos, meses:d.meses, carteira:d.carteira, imports:d.imports||[], fmt:d.fmt||null } }; }
  catch(e){ falha(e); }
  desenharExtratos();
}
function extClasses(){ const D=st.ext.D; return [...new Set([...D.depara.map(x=>extLimpa(x.c)), ...D.regras.map(x=>extLimpa(x.c))])].sort((a,b)=>a.localeCompare(b,'pt-BR')); }
function desenharExtratos(){
  try{ consRelatorio(); }catch(e){}
  if(!st.ext) return;
  const D = st.ext.D, P = extProcessar(D); st.ext.P = P;
  const n = D.lanc.length, ds = D.lanc.map(l=>l.d).sort();
  $('extResumo').textContent = n ? `${extDataBR(ds[0])} a ${extDataBR(ds[ds.length-1])}` : 'nenhum extrato importado';
  $('extDrop').classList.toggle('mini', n>0); $('extBox').classList.toggle('temext', n>0);
  // bancos e situação da classificação, em blocos
  const porB = {}; for(const l of D.lanc){ const x = porB[l.b] = porB[l.b] || { n:0, ini:l.d, fim:l.d }; x.n++; if(l.d<x.ini) x.ini=l.d; if(l.d>x.fim) x.fim=l.d; }
  const blocosB = Object.entries(porB).map(([b,x])=>`<div class="ckpi"><span>${esc(extNomeBanco(b))}</span><b>${x.n.toLocaleString('pt-BR')} <i>lançamentos</i></b><small>${extDataBR(x.ini)} a ${extDataBR(x.fim)}</small></div>`).join('');
  const falta = P.pend.length + P.semCat.length;
  $('extBancos').innerHTML = !n
    ? '<div class="nodata">Arraste os extratos acima. Se a empresa já tem a planilha de conciliação, comece por "Importar planilha de referência" (em Mais): ela traz as regras, o de-para e o histórico.</div>'
    : blocosB + (falta
      ? `<a class="ckpi alerta" href="#extPend"><span>Falta classificar</span><b>${P.pend.length ? `${P.pend.length} <i>lançamento(s)</i>` : `${P.semCat.length} <i>classificação(ões)</i>`}</b><small>${P.pend.length && P.semCat.length ? `e ${P.semCat.length} classificação(ões) sem linha da DRE · ` : ''}ficam fora da DRE até resolver</small></a>`
      : `<div class="ckpi"><span>Classificação</span><b class="ctpg">✓ Em dia</b><small>todos os lançamentos entram na DRE</small></div>`);
  // a classificar
  const cls = extClasses(), lista = `<datalist id="extClsLista">${cls.map(c=>`<option value="${esc(c)}">`).join('')}</datalist>`;
  const pend = P.pend.slice().sort((a,b)=>b.d.localeCompare(a.d)).slice(0,150);
  $('extPend').innerHTML = (P.pend.length ? `<div class="extsub"><h4>A classificar<span>escolha a classificação; a regra aplica a mesma aos próximos lançamentos com esse texto</span></h4>
      <table class="ctab extt extl"><thead><tr><th>Lançamento</th><th class="cv2">Valor</th><th>Classificação</th><th class="ca"></th></tr></thead><tbody>
      ${pend.map(l=>`<tr data-c="${esc(l.c)}"><td class="extx"><b title="${esc(l.p)}">${esc(l.p)}</b><small>${esc(extNomeBanco(l.b))} · ${extDataBR(l.d)}</small></td><td class="cv2 ${l.v<0?'neg':'pos'}">${brl2(l.v)}</td>
        <td><input class="extcls" list="extClsLista" placeholder="Escolha ou digite uma nova" aria-label="Classificação"><label class="extrg" title="Desmarque para classificar só este lançamento"><input type="checkbox" class="extmk" checked><span>Regra:</span><input class="extpad" value="${esc(extSugerirPadrao(l))}" aria-label="Texto da regra"></label></td>
        <td class="ca"><button class="btn sm primary extok" type="button">Salvar</button></td></tr>`).join('')}
      </tbody></table>${lista}${P.pend.length>150?'<small class="hint">Mostrando os 150 mais recentes.</small>':''}</div>` : '')
    + (P.semCat.length ? `<div class="extsub"><h4>Classificações sem linha da DRE<span>escolha onde cada uma entra no resultado ("//" = fora do resultado)</span></h4>
      <table class="ctab extt extl"><tbody>${P.semCat.map(x=>`<tr data-cls="${esc(x.classe)}"><td class="extx"><b>${esc(x.classe)}</b><small>${x.n} lançamento(s)</small></td><td class="cv2 ${x.total<0?'neg':'pos'}">${brl2(x.total)}</td>
        <td class="extcatc"><select class="extcat" aria-label="Linha da DRE"><option value="">Escolha a linha da DRE…</option>${EXT_CATEGORIAS.map(c=>`<option>${esc(c)}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></div>` : '');
  // faturamento e rendimentos por mês
  const ano = ds.length ? +ds[ds.length-1].slice(0,4) : new Date().getFullYear(), mesesM = new Map(D.meses.map(x=>[x.m,x]));
  $('extMeses').innerHTML = `<table class="ctab extt"><thead><tr><th>Mês</th><th class="cv2">Faturamento bruto (R$)</th><th class="cv2">Rendimentos das aplicações (R$)</th></tr></thead><tbody>
    ${MESES.map((m,i)=>{ const k=`${ano}-${String(i+1).padStart(2,'0')}`, x=mesesM.get(k)||{}; return `<tr data-m="${k}"><td>${m}/${ano}</td><td class="cv2"><input inputmode="decimal" data-f value="${x.f!=null?brl2(x.f):''}" placeholder="0,00"></td><td class="cv2"><input inputmode="decimal" data-r value="${x.r!=null?brl2(x.r):''}" placeholder="0,00"></td></tr>`; }).join('')}
    </tbody></table><small class="hint">O faturamento (notas emitidas) e os rendimentos das aplicações não vêm no extrato da conta corrente. Cada alteração salva sozinha.</small>`;
  // saldos iniciais
  const contas = [...new Set([...Object.keys(porB), ...D.saldos.map(s=>s.conta.replace(/_aplic$/,''))])].flatMap(b=>['bb','sicredi'].includes(b) ? [b, b+'_aplic'] : [b]);
  const ini = `${ano-1}-12-31`;
  $('extSaldos').innerHTML = `<table class="ctab extt extl"><thead><tr><th>Conta</th><th class="cd2">Data</th><th class="cv2">Saldo (R$)</th><th>Saldos já conhecidos</th></tr></thead><tbody>
    ${contas.map(c=>{ const pts = D.saldos.filter(s=>s.conta===c); const man = pts.filter(s=>s.o==='manual').sort((a,b)=>a.d<b.d?-1:1)[0];
      const nome = c.endsWith('_aplic') ? extNomeBanco(c.replace(/_aplic$/,''))+' · aplicação' : extNomeBanco(c)+' · conta';
      return `<tr data-conta="${esc(c)}"><td>${esc(nome)}</td><td class="cd2"><input type="date" data-d value="${man?man.d:ini}"></td><td class="cv2"><input inputmode="decimal" data-s value="${man?brl2(man.s):''}" placeholder="0,00"></td>
        <td><small class="hint" style="margin:0">${pts.length ? `${pts.length} (último: ${extDataBR(pts[pts.length-1].d)} · ${brl2(pts[pts.length-1].s)})` : 'nenhum: informe o saldo inicial'}</small></td></tr>`; }).join('') || '<tr><td colspan="4">Importe um extrato primeiro.</td></tr>'}
    </tbody></table><small class="hint">O saldo de cada fim de mês parte do último saldo conhecido (do extrato, da planilha ou informado aqui) e soma os lançamentos depois dele. BB, Sicredi e Stone já trazem o saldo no próprio extrato; a Cora não.</small>`;
  // carteira de clientes
  const porCart = {}; D.carteira.forEach(x=>{ const t = porCart[x.b] = porCart[x.b] || { n:0, v:0 }; t.n++; t.v += x.v; });
  $('extCartBanco').innerHTML = [...new Set([...Object.keys(porB), 'bb','cora','stone','sicredi'])].map(b=>`<option value="${b}">${esc(extNomeBanco(b))}</option>`).join('');
  $('extCartInfo').textContent = Object.keys(porCart).length ? 'Carteira atual: ' + Object.entries(porCart).map(([b,x])=>`${extNomeBanco(b)} ${x.n} título(s) · ${curto(x.v)}`).join(' · ') : 'Nenhuma carteira colada ainda.';
}
// texto sugerido para a regra: o nome da outra parte (sem datas e números longos) + se é entrada ou saída,
// para a mesma empresa pagando e recebendo não cair na mesma classificação
// datas e números longos (CPF, documento) viram "*" (qualquer texto), para a regra pegar o mesmo lançamento nos próximos meses
function extSugerirPadrao(l){
  const troca = t => String(t||'').replace(/[*?]/g,' ').replace(/\b\d{2}\/\d{2}(\/\d{2,4})?( \d{2}:\d{2})?\b/g,'*').replace(/\b\d{6,}\b/g,'*');
  const partes = l.p.split(/\s*\|\s*/).map(t=>extLimpa(troca(t))).filter(x=>x && x!=='*');
  let nome = partes.length > 1 ? partes[partes.length-1] : partes[0] || '';
  if(partes.length > 1 && nome.replace(/[*\s]/g,'').length < 3) nome = partes[0];
  nome = nome.replace(/\s*\*\s*/g,'*').replace(/\*+/g,'*').replace(/^\*|\*$/g,'').slice(0,70);
  return (nome ? nome + '*' : '') + (l.v < 0 ? 'SAÍDA' : 'ENTRADA'); }

// salvar classificação de um lançamento (com ou sem regra nova)
$('extPend').addEventListener('click', async e=>{
  const b = e.target.closest('.extok'); if(!b) return;
  const tr = b.closest('tr'), l = st.ext.D.lanc.find(x=>x.c===tr.dataset.c); if(!l) return;
  const digitada = extLimpa(tr.querySelector('.extcls').value); if(!digitada) return toast('Escolha ou digite a classificação.');
  const classe = extClasses().find(c=>extChaveClasse(c)===extChaveClasse(digitada)) || digitada.toUpperCase();
  const regra = tr.querySelector('.extmk').checked, padrao = extLimpa(tr.querySelector('.extpad').value);
  b.disabled = true;
  try{
    if(regra){ if(!padrao) throw new Error('Escreva o texto da regra.');
      if(!extPadrao(padrao).test(extTextoRegra(l))) throw new Error('Esse texto não aparece no lançamento: a regra não pegaria ele.');
      await extApi('regra', {method:'POST', body:{ b:l.b, p:padrao, c:classe }}); st.ext.D.regras.push({ b:l.b, o:-1e9+st.ext.D.regras.length, p:padrao, c:classe });
      const agora = extProcessar(st.ext.D).pend.length; toast(`Regra criada. ${P0(st.ext.P.pend.length - agora)} lançamento(s) classificados.`); }
    else { await extApi('manual', {method:'PUT', body:{ chaves:[l.c], classe, texto:`${extNomeBanco(l.b)} ${extDataBR(l.d)} ${l.p} ${brl2(l.v)}` }}); l.m = classe; toast('Lançamento classificado'); }
    extMarcarDesatualizado(); desenharExtratos();
  }catch(err){ falha(err); b.disabled = false; }
});
const P0 = n => Math.max(0, n);
$('extPend').addEventListener('change', async e=>{
  const s = e.target.closest('.extcat'); if(!s || !s.value) return;
  const classe = s.closest('tr').dataset.cls;
  try{ await extApi('depara', {method:'PUT', body:{ classe, categoria:s.value }}); st.ext.D.depara.push({ c:classe, k:s.value }); extMarcarDesatualizado(); desenharExtratos(); toast(`${classe} → ${s.value}`); }
  catch(err){ falha(err); }
});
$('extMeses').addEventListener('change', async e=>{
  const tr = e.target.closest('tr[data-m]'); if(!tr) return;
  const f = tr.querySelector('[data-f]').value.trim(), r = tr.querySelector('[data-r]').value.trim();
  const fv = f ? lerValor(f) : '', rv = r ? lerValor(r) : '';
  if(Number.isNaN(fv) || Number.isNaN(rv)) return toast('Valor inválido. Use por exemplo 1.234,56');
  try{ await extApi('mes', {method:'PUT', body:{ mes:tr.dataset.m, faturamento:fv, rendimento:rv }});
    const D = st.ext.D, x = D.meses.find(m=>m.m===tr.dataset.m); if(x){ x.f = fv===''?null:fv; x.r = rv===''?null:rv; } else D.meses.push({ m:tr.dataset.m, f:fv===''?null:fv, r:rv===''?null:rv });
    extMarcarDesatualizado(); toast('Salvo'); }
  catch(err){ falha(err); }
});
$('extSaldos').addEventListener('change', async e=>{
  const tr = e.target.closest('tr[data-conta]'); if(!tr) return;
  const d = tr.querySelector('[data-d]').value, sv = tr.querySelector('[data-s]').value.trim();
  if(!d) return; const s = sv ? lerValor(sv) : '';
  if(Number.isNaN(s)) return toast('Valor inválido. Use por exemplo 1.234,56');
  try{ await extApi('saldo', {method:'PUT', body:{ conta:tr.dataset.conta, d, s }});
    const D = st.ext.D; D.saldos = D.saldos.filter(x=>!(x.conta===tr.dataset.conta && x.d===d)); if(s!=='') D.saldos.push({ conta:tr.dataset.conta, d, s, o:'manual' });
    extMarcarDesatualizado(); desenharExtratos(); toast('Saldo salvo'); }
  catch(err){ falha(err); }
});
$('bExtCart').onclick = async () => {
  const banco = $('extCartBanco').value, linhas = $('extCartTxt').value.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const itens = [];
  for(const l of linhas){ const c = l.includes('\t') ? l.split('\t') : l.split(';'); if(c.length < 4) continue;
    const v = extNum(c[3]); if(isNaN(v) || /^nome$/i.test(extLimpa(c[0]))) continue;
    itens.push({ n:extLimpa(c[0]), c:extLimpa(c[1]), venc:extData(c[2]), v }); }
  if(!itens.length) return toast('Não achei linhas no formato: nome, classificação, vencimento, valor (colunas copiadas do Excel).');
  try{ await extApi('carteira', {method:'POST', body:{ banco, itens }}); st.ext.D.carteira = st.ext.D.carteira.filter(x=>x.b!==banco).concat(itens.map(i=>({ b:banco, n:i.n, c:i.c, venc:i.venc, v:i.v })));
    $('extCartTxt').value=''; extMarcarDesatualizado(); desenharExtratos(); toast(`${itens.length} título(s) de ${extNomeBanco(banco)} salvos`); }
  catch(err){ falha(err); }
};

// importar extratos (vários arquivos de uma vez)
// efeito de uma importação: o que entrou (por classificação) e o que mudou no painel (antes → depois)
const EXT_CONTAS_ROT = { bb:'BB · conta', rende:'BB · aplicação', sic:'Sicredi · conta', aplSic:'Sicredi · aplicação', stone:'Stone', cora:'Cora' };
function extRotuloConta(k, nb){ nb = nb || {}; const base = { bb:nb.bb, rende:nb.rende, sic:nb.sic, aplSic:nb.aplSic, stone:nb.stone, cora:nb.cora }[k];
  if(!base) return EXT_CONTAS_ROT[k]; return k==='rende'||k==='aplSic' ? base+' · aplicação' : (k==='bb'||k==='sic' ? base+' · conta' : base); }
function extImpacto(M0, M1, novos){
  const porCls = {};
  for(const l of novos){ const k = l.cls || 'A CLASSIFICAR';
    const x = porCls[k] = porCls[k] || { classe:k, cat: l.cls ? (l.cat===undefined ? '(sem linha da DRE)' : (norm(l.cat) ? l.cat : 'fora da DRE (//)')) : '—', n:0, total:0 };
    x.n++; x.total = Math.round((x.total + l.v)*100)/100; }
  const dre = [], saldos = [];
  if(M1){ const mesmo = M0 && M0.ano === M1.ano;
    const vistos = new Set();
    for(const r of M1.modelo.dre.rows){ if(vistos.has(r.key)) continue; vistos.add(r.key);
      const a = mesmo ? (M0.modelo.dre.by(r.key)||{}).vals || Array(12).fill(0) : Array(12).fill(0);
      r.vals.forEach((v,i)=>{ const d = v - (a[i]||0); if(Math.abs(d) > 0.005) dre.push([r.label, i+1, Math.round((a[i]||0)*100)/100, Math.round(v*100)/100]); }); }
    for(const k of Object.keys(EXT_CONTAS_ROT)){ const b1 = M1.modelo.contas[k]; if(!b1) continue; const b0 = mesmo ? M0.modelo.contas[k] || [] : [];
      b1.forEach((v,i)=>{ if(v==null) return; const a = b0[i]; if(a==null || Math.abs(v-a) > 0.005) saldos.push([extRotuloConta(k, M1.modelo.bancos), i+1, a==null?null:Math.round(a*100)/100, Math.round(v*100)/100]); }); } }
  return { porClasse:Object.values(porCls).sort((a,b)=>a.total-b.total), dre, saldos, ano: M1 ? M1.ano : null };
}
// importar extratos (vários arquivos de uma vez); cada arquivo vira uma linha do log com o efeito no painel
let extFila = Promise.resolve();
function extImportarArquivos(files){ extFila = extFila.then(()=>extImportarAgora(files)); return extFila; }
async function extImportarAgora(files){
  if(!files.length || !st.emp || !st.ext) return;
  $('extDrop').classList.add('busy'); const res = []; let ultimoImp = null;
  try{
    for(const f of files){
      if(await extEhPlanilhaReferencia(f)){ await extImportarPlanilha(f); continue; }
      const x = await extLerArquivo(f), D = st.ext.D, existentes = new Set(D.lanc.map(l=>l.c));
      if(D.regras.length && !D.regras.some(r=>r.b===x.banco) && !await confirmar(`Nenhuma regra do ${extNomeBanco(x.banco)} nesta empresa`,
        `Esta empresa ainda não tem as regras de classificação do ${extNomeBanco(x.banco)} (elas vêm da planilha de referência). Se importar "${f.name}" agora, tudo entra como "A classificar". O melhor é clicar em "Importar planilha de referência" antes. Importar mesmo assim?`, 'Importar mesmo assim')){ res.push(`${f.name}: não importado`); continue; }
      const novos = x.itens.filter(i=>!existentes.has(i.c)).map(i=>({ c:i.c, b:i.b, d:i.d, p:i.p, v:i.v, m:null }));
      const sal = x.saldos.map(s=>({ ...s, o:'extrato' }));
      let M0 = null, M1 = null; try{ if(D.lanc.length) M0 = extMontarModelo(D); }catch(e){}
      const D1 = { ...D, lanc:D.lanc.concat(novos), saldos:D.saldos.filter(s=>!sal.some(n=>n.conta===s.conta && n.d===s.d)).concat(sal) };
      try{ M1 = extMontarModelo(D1); }catch(e){}
      const detalhe = extImpacto(M0, M1, novos);
      const r = await extApi('lancamentos', {method:'POST', body:{ itens:x.itens.map(i=>({ c:i.c, b:i.b, d:i.d, p:i.p, v:i.v })), saldos:sal, log:{ tipo:'extrato', arquivo:f.name, banco:x.banco, detalhe } }});
      novos.forEach(l=>{ l.i = r.importId; }); D.lanc = D1.lanc; D.saldos = D1.saldos; ultimoImp = r.importId;
      res.push(`${extNomeBanco(x.banco)}: ${r.novos} novo(s)${r.repetidos?`, ${r.repetidos} já importado(s)`:''}`);
    }
    if(res.length){
      toast(res.join(' · ') + (!st.ext.D.regras.length ? ' · classifique em "A classificar": cada classificação vira regra para os próximos meses' : ''));
      await carregarExtratos(); await extGerarPainel(true);
      if(ultimoImp) extAbrirPlanilha({ aba:'log', imp:ultimoImp }); }
  }catch(err){ falha(err); }
  $('extDrop').classList.remove('busy'); $('extFile').value='';
}
$('extDrop').onclick = () => $('extFile').click();
$('bExtImp').onclick = () => $('extFile').click();
// com extratos já importados a área de soltar fica escondida: aparece ao arrastar arquivos sobre o bloco
['dragenter','dragover'].forEach(t=>$('extBox').addEventListener(t, e=>{ if(e.dataTransfer && [...e.dataTransfer.types].includes('Files')){ e.preventDefault(); $('extBox').classList.add('arrasta'); } }));
$('extBox').addEventListener('dragleave', e=>{ if(!e.relatedTarget || !$('extBox').contains(e.relatedTarget)) $('extBox').classList.remove('arrasta'); });
$('extBox').addEventListener('drop', e=>{ $('extBox').classList.remove('arrasta'); if(e.target.closest('#extDrop')) return; const f = e.dataTransfer && [...e.dataTransfer.files]; if(f && f.length){ e.preventDefault(); e.stopPropagation(); $('drop').classList.remove('over'); extImportarArquivos(f); } });

$('extFile').onchange = e => extImportarArquivos([...e.target.files]);
['dragover','dragenter'].forEach(t=>$('extDrop').addEventListener(t, e=>{ e.preventDefault(); $('extDrop').classList.add('over'); }));
['dragleave','drop'].forEach(t=>$('extDrop').addEventListener(t, e=>{ e.preventDefault(); if(t==='drop') e.stopPropagation(); $('extDrop').classList.remove('over'); }));
$('extDrop').addEventListener('drop', e=>{ e.stopPropagation(); $('extBox').classList.remove('arrasta'); $('drop').classList.remove('over'); extImportarArquivos([...e.dataTransfer.files]); });

// importar a planilha de conciliação (regras, de-para, histórico, saldos, faturamento)
$('bExtPlan').onclick = () => $('extPlan').click();
$('extPlan').onchange = e => { const f = e.target.files[0]; e.target.value=''; if(f) extFila = extFila.then(()=>extImportarPlanilha(f)); };
async function extEhPlanilhaReferencia(f){
  if(!/\.xls[xbm]?$/i.test(f.name)) return false;
  try{ await carregarXLSX(); const wb = XLSX.read(await f.arrayBuffer(), {type:'array', bookSheets:true});
    return wb.SheetNames.some(n=>norm(n)==='regras'); }catch(e){ return false; }
}
async function extImportarPlanilha(f){
  if(!await confirmar('Importar a planilha de referência?', 'As regras e o de-para da empresa serão substituídos pelos da planilha, e os lançamentos dela entram no histórico (os que já existem não duplicam).', 'Importar')) return;
  $('bExtPlan').disabled = true; toast('Lendo a planilha…');
  try{
    await carregarXLSX();
    const P = extLerPlanilha(XLSX.read(await f.arrayBuffer(), {type:'array', cellFormula:true}));
    await extApi('config', {method:'POST', body:{ regras:P.regras, depara:P.depara, origem:f.name }});
    const r = await extApi('lancamentos', {method:'POST', body:{ itens:P.itens.map(i=>({ c:i.c, b:i.b, d:i.d, p:i.p, v:i.v, m:i.m })), saldos:P.saldos, manualPrevalece:true,
      log:{ tipo:'planilha', arquivo:f.name, banco:P.abas.map(a=>a.banco).join(','), detalhe:{ abas:P.abas, regras:P.regras.length, depara:P.depara.length, saldos:P.saldos.length, meses:P.meses.length } } }});
    for(const m of P.meses) await extApi('mes', {method:'PUT', body:{ mes:m.mes, faturamento:m.f ?? '', rendimento:m.r ?? '', semLog:true }});
    toast(`Planilha importada: ${P.regras.length} regras, ${P.depara.length} classificações, ${r.novos.toLocaleString('pt-BR')} lançamentos novos (${P.abas.map(a=>extNomeBanco(a.banco)).join(', ')})`);
    await carregarExtratos(); await extGerarPainel(true);
  }catch(err){ falha(err); }
  $('bExtPlan').disabled = false;
}

// gerar o painel a partir dos lançamentos
// qualquer mudança (extrato, faturamento, saldo, carteira, regra, classificação) republica o painel sozinha
let extTimerPainel = null;
function extMarcarDesatualizado(){
  $('extBox').classList.add('desat');
  clearTimeout(extTimerPainel); extTimerPainel = setTimeout(()=>{ extFila = extFila.then(()=>extGerarPainel(true)); }, 1200);
}
async function extGerarPainel(auto){
  clearTimeout(extTimerPainel);
  if(!st.ext || !st.ext.D.lanc.length) return auto ? null : toast('Importe os extratos primeiro.');
  try{
    const D = st.ext.D, M = extMontarModelo(D), pend = M.P.pend.length;
    const falta = !D.regras.length ? 'ainda não há regras: classifique os lançamentos em "A classificar" (ou importe a planilha de referência)'
      : !D.depara.length ? 'escolha a linha da DRE das classificações em "Classificações sem linha da DRE" (ou importe a planilha de referência)'
      : '';
    // lançamentos sem classificação não travam a atualização: ficam fora do painel e aparecem no aviso
    if(!auto && !falta && pend > Math.max(20, D.lanc.length * 0.1) && !await confirmar('Atualizar o painel?', `${pend.toLocaleString('pt-BR')} de ${D.lanc.length.toLocaleString('pt-BR')} lançamentos estão sem classificação e ficam fora do painel até serem classificados.`, 'Atualizar')) return null;
    if(falta){
      if(auto){ toast(`O painel NÃO foi atualizado: ${falta}.`); $('extBox').classList.add('desat'); return null; }
      if(!await confirmar('Atualizar o painel mesmo assim?', `Atenção: ${falta}. O painel publicado vai ser substituído por um com esses dados incompletos.`, 'Atualizar mesmo assim')) return null;
    }
    const modelo = serializeModel(M.modelo);
    const rel = await api('relatorios', {method:'POST', body:{ empresaId:st.emp.id, arquivo:`Extratos até ${extDataBR(M.ultData)}`, modelo }});
    st.cache.set(rel.id, {...rel, modelo}); st.relId = rel.id; st.m = null; st.rendered = null;
    await carregarHistorico(); st.emp = await api('empresas?id='+st.emp.id); cabecalho();
    $('extBox').classList.remove('desat');
    toast(`Painel atualizado até ${extDataBR(M.ultData)}${M.P.pend.length ? ` · ${M.P.pend.length} lançamento(s) a classificar ficaram fora` : ''}`);
    return true;
  }catch(err){ falha(err); }
}
$('bExtGerar').onclick = () => extGerarPainel(false);

/* =====================================================================
   PLANILHA DA EMPRESA ("Excel" embutido): log, extratos, regras, de-para, resumos, DRE, saldos…
   Mostra o que cada importação trouxe e como foi classificado; baixa tudo em .xlsx.
   ===================================================================== */
const xlLetra = i => { let s=''; i++; while(i>0){ const r=(i-1)%26; s=String.fromCharCode(65+r)+s; i=Math.floor((i-1)/26); } return s; };
const XL = { abas:[], aba:null, imp:null, soNovo:false, busca:'', sel:null, fmt:{}, idx:[], repintar:null };
const XL_FONTES = [['','Fonte padrão'],['Arial, Helvetica, sans-serif','Arial'],['Calibri, Carlito, "Segoe UI", sans-serif','Calibri'],['Verdana, Geneva, sans-serif','Verdana'],
  ['"Trebuchet MS", Tahoma, sans-serif','Trebuchet'],['Georgia, serif','Georgia'],['"Times New Roman", Times, serif','Times New Roman'],['"Courier New", Courier, monospace','Courier New']];
const XL_TAM = [10,11,12,13,14,16,18,20,24];
const XL_COR = /^#[0-9a-f]{6}$/i;
// o site usa zoom de 90% no computador: posições da tela precisam ser divididas por ele
const xlZ = () => parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
const xlAbaAtual = () => XL.abas.find(a=>a.id===XL.aba);
const xlFmtAba = (id=XL.aba) => { const f = XL.fmt.abas = XL.fmt.abas || {}; return f[id] = f[id] || {}; };
const xlChaveCel = (rk, j) => rk + '\u00a6' + j;
// estilo de uma célula = coluna < linha < célula
function xlEstilo(aba, i, j){
  const F = (XL.fmt.abas||{})[aba.id]; if(!F) return null; const rk = aba.keys[i];
  const a = F.c && F.c[j], b = F.r && F.r[rk], c = F.x && F.x[xlChaveCel(rk, j)];
  return a || b || c ? { ...a, ...b, ...c } : null;
}
function xlCss(s){
  if(!s) return ''; let t = '';
  if(s.b) t += 'font-weight:700;'; else if(s.b===false) t += 'font-weight:400;';
  if(s.i) t += 'font-style:italic;';
  const dec = [s.u ? 'underline' : '', s.s ? 'line-through' : ''].filter(Boolean).join(' '); if(dec) t += `text-decoration:${dec};`;
  if(XL_COR.test(s.c||'')) t += `color:${s.c};`;
  if(XL_COR.test(s.f||'')){ t += `background:${s.f};`; if(!XL_COR.test(s.c||'')) t += 'color:#1d1d1f;'; }
  if(['left','center','right'].includes(s.a)) t += `text-align:${s.a};`;
  if(s.fn && XL_FONTES.some(f=>f[0]===s.fn)) t += `font-family:${s.fn};`;
  if(XL_TAM.includes(+s.fs)) t += `font-size:${+s.fs}px;`;
  return t;
}
const xlTexto = (v, c) => v==null || v==='' ? '' : c.k==='num' ? brl2(+v) : c.k==='int' ? (+v).toLocaleString('pt-BR') : c.k==='data' ? extDataBR(v) : String(v);
let xlTimer = null;
function xlSalvarFmt(){
  st.ext.D.fmt = XL.fmt; clearTimeout(xlTimer);
  const emp = st.emp.id;
  xlTimer = setTimeout(()=>api(`extratos?empresa=${emp}&acao=formato`, {method:'PUT', body:{ fmt:XL.fmt }}).catch(falha), 700);
}
// filtros e ordenação (como o AutoFiltro do Excel)
function xlFiltrar(aba, idx){
  const F = (XL.fmt.abas||{})[aba.id] || {};
  if(F.filtro && F.f) for(const [j, c] of Object.entries(F.f)){ const col = aba.cols[j]; if(!col) continue;
    const set = c.v ? new Set(c.v) : null, t = c.t ? norm(c.t) : '';
    idx = idx.filter(i=>{ const s = xlTexto(aba.rows[i][j], col); return (!set || set.has(s)) && (!t || norm(s).includes(t)); }); }
  if(F.filtro && F.o && aba.cols[F.o.j]){ const j = F.o.j, d = F.o.d, col = aba.cols[j];
    const val = v => v==null || v==='' ? null : (col.k==='num' || col.k==='int') ? +v : String(v);
    idx = idx.slice().sort((a,b)=>{ const x = val(aba.rows[a][j]), y = val(aba.rows[b][j]); if(x==null && y==null) return 0; if(x==null) return 1; if(y==null) return -1;
      return (typeof x==='number' ? x-y : x.localeCompare(y, 'pt-BR', {numeric:true})) * d; }); }
  return idx;
}
// aplica (ou limpa, com null) uma formatação na seleção
function xlAplicar(props){
  const aba = xlAbaAtual(), s = XL.sel; if(!aba) return;
  if(!s) return toast('Selecione células, linhas (pelo número) ou colunas (pela letra) primeiro.');
  const F = xlFmtAba(aba.id), ka = Math.min(s.k0,s.k1), kb = Math.max(s.k0,s.k1), ja = Math.min(s.j0,s.j1), jb = Math.max(s.j0,s.j1);
  const mexe = (obj, key) => { if(props===null){ delete obj[key]; return; }
    const n = { ...obj[key], ...props }; Object.keys(n).forEach(p=>{ if(n[p]==null || n[p]==='') delete n[p]; });
    if(Object.keys(n).length) obj[key] = n; else delete obj[key]; };
  if(s.modo==='col' || s.modo==='tudo'){
    const j0 = s.modo==='tudo' ? 0 : ja, j1 = s.modo==='tudo' ? aba.cols.length-1 : jb; F.c = F.c || {};
    for(let j=j0; j<=j1; j++) mexe(F.c, j);
    if(props===null){ if(F.x) for(const k of Object.keys(F.x)){ const j = +k.split('\u00a6').pop(); if(j>=j0 && j<=j1) delete F.x[k]; } if(s.modo==='tudo') delete F.r; }
  } else if(s.modo==='lin'){
    F.r = F.r || {};
    for(let k=ka; k<=kb; k++){ const rk = aba.keys[XL.idx[k]]; if(rk==null) continue; mexe(F.r, rk); if(props===null && F.x) aba.cols.forEach((_,j)=>delete F.x[xlChaveCel(rk, j)]); }
  } else {
    if((kb-ka+1)*(jb-ja+1) > 20000) return toast('Seleção grande demais. Para formatar a coluna inteira, clique na letra dela.');
    F.x = F.x || {};
    for(let k=ka; k<=kb; k++){ const rk = aba.keys[XL.idx[k]]; if(rk==null) continue; for(let j=ja; j<=jb; j++) mexe(F.x, xlChaveCel(rk, j)); }
  }
  ['c','r','x'].forEach(k=>{ if(F[k] && !Object.keys(F[k]).length) delete F[k]; });
  if(XL.repintar) XL.repintar(); xlBarra(); xlSalvarFmt();
}
// estilo da célula ativa (para acender os botões da barra)
function xlEstiloAtivo(){
  const aba = xlAbaAtual(), s = XL.sel; if(!aba || !s) return {};
  if(s.modo==='col' || s.modo==='tudo'){ const F = (XL.fmt.abas||{})[aba.id] || {}; return (F.c && F.c[s.modo==='tudo'?0:s.j0]) || {}; }
  const i = XL.idx[s.k0]; return i==null ? {} : xlEstilo(aba, i, s.modo==='lin' ? 0 : s.j0) || {};
}
function xlBarra(){
  const bar = $('xlTool'); if(!bar) return;
  const aba = xlAbaAtual(), F = aba ? ((XL.fmt.abas||{})[aba.id] || {}) : {}, e = xlEstiloAtivo();
  bar.querySelectorAll('[data-t]').forEach(b=>b.classList.toggle('on', !!e[b.dataset.t]));
  bar.querySelectorAll('[data-al]').forEach(b=>b.classList.toggle('on', e.a===b.dataset.al));
  $('xlFonte').value = e.fn || ''; $('xlTam').value = e.fs || '';
  $('xlCorT').value = XL_COR.test(e.c||'') ? e.c : '#1d1d1f'; $('xlCorF').value = XL_COR.test(e.f||'') ? e.f : '#fff2cc';
  $('xlCorT').parentElement.style.setProperty('--cc', $('xlCorT').value); $('xlCorF').parentElement.style.setProperty('--cc', $('xlCorF').value);
  $('xlRegTools').hidden = !aba || aba.id!=='regras';
  $('xlGradeB').classList.toggle('on', !F.semGrade); $('xlFiltroB').classList.toggle('on', !!F.filtro);
  const nf = F.filtro && F.f ? Object.keys(F.f).length : 0; $('xlLimparF').hidden = !(nf || (F.filtro && F.o));
  const s = XL.sel; $('xlSelInfo').textContent = !s ? 'Nada selecionado' : s.modo==='tudo' ? 'Planilha inteira' : s.modo==='col'
    ? `Coluna ${xlLetra(Math.min(s.j0,s.j1))}${s.j0!==s.j1?':'+xlLetra(Math.max(s.j0,s.j1)):''}`
    : s.modo==='lin' ? `${Math.abs(s.k1-s.k0)+1} linha(s)` : `${xlLetra(Math.min(s.j0,s.j1))}${Math.min(s.k0,s.k1)+2}${s.k0!==s.k1||s.j0!==s.j1 ? ':'+xlLetra(Math.max(s.j0,s.j1))+(Math.max(s.k0,s.k1)+2) : ''}`;
}
function xlAbrirFiltro(j, btn){
  document.querySelectorAll('.xlpop').forEach(x=>x.remove());
  const aba = xlAbaAtual(), F = xlFmtAba(aba.id), col = aba.cols[j], atual = (F.f||{})[j] || {};
  const vals = [...new Set(aba.rows.map(r=>xlTexto(r[j], col)))].sort((a,b)=>a.localeCompare(b,'pt-BR',{numeric:true}));
  const lista = vals.slice(0, 1500);
  const pop = document.createElement('div'); pop.className = 'xlpop';
  pop.innerHTML = `<button type="button" data-o="1">↑ Ordenar ${col.k==='num'||col.k==='int'?'do menor para o maior':col.k==='data'?'do mais antigo para o mais novo':'de A a Z'}</button>
    <button type="button" data-o="-1">↓ Ordenar ${col.k==='num'||col.k==='int'?'do maior para o menor':col.k==='data'?'do mais novo para o mais antigo':'de Z a A'}</button>
    <input type="search" class="xlpop-t" placeholder="Contém o texto…" value="${esc(atual.t||'')}">
    <input type="search" class="xlpop-q" placeholder="Procurar na lista">
    <label class="xlpop-all"><input type="checkbox"> (Selecionar tudo)</label>
    <div class="xlpop-l">${lista.map((v,i)=>`<label><input type="checkbox" data-i="${i}"${!atual.v || atual.v.includes(v) ? ' checked' : ''}> <span>${esc(v || '(vazias)')}</span></label>`).join('')}</div>
    ${vals.length > lista.length ? `<small>Mostrando ${lista.length} de ${vals.length} valores; use "Contém o texto".</small>` : ''}
    <div class="xlpop-b"><button type="button" class="btn sm" data-x>Limpar filtro</button><button type="button" class="btn sm primary" data-ok>Aplicar</button></div>`;
  document.body.append(pop);
  const r = btn.getBoundingClientRect(), W = Math.min(280, innerWidth - 16);
  const z = xlZ(); pop.style.width = W + 'px'; pop.style.left = Math.max(8, Math.min(r.left/z, innerWidth/z - W - 8)) + 'px'; pop.style.top = Math.max(8, Math.min(r.bottom/z + 4, innerHeight/z - 380)) + 'px';
  const cbs = [...pop.querySelectorAll('.xlpop-l input')], all = pop.querySelector('.xlpop-all input');
  const sync = () => { all.checked = cbs.every(c=>c.checked); all.indeterminate = !all.checked && cbs.some(c=>c.checked); }; sync();
  all.onchange = () => { cbs.forEach(c=>{ if(c.closest('label').style.display!=='none') c.checked = all.checked; }); sync(); };
  pop.querySelector('.xlpop-l').onchange = sync;
  pop.querySelector('.xlpop-q').oninput = e => { const q = norm(e.target.value); cbs.forEach((c,i)=>{ c.closest('label').style.display = !q || norm(lista[i]).includes(q) ? '' : 'none'; }); };
  const fechar = () => { pop.remove(); document.removeEventListener('mousedown', fora, true); };
  const fora = e => { if(!pop.contains(e.target)) fechar(); };
  setTimeout(()=>document.addEventListener('mousedown', fora, true), 0);
  const fim = () => { ['f','o'].forEach(k=>{ if(F[k] && typeof F[k]==='object' && !Object.keys(F[k]).length) delete F[k]; }); fechar(); XL.sel = null; xlDesenhar(); xlSalvarFmt(); };
  pop.querySelectorAll('[data-o]').forEach(b=>b.onclick = () => { F.o = { j, d:+b.dataset.o }; fim(); });
  pop.querySelector('[data-x]').onclick = () => { if(F.f) delete F.f[j]; if(F.o && F.o.j===j) delete F.o; fim(); };
  pop.querySelector('[data-ok]').onclick = () => {
    const marcados = cbs.filter(c=>c.checked).map(c=>lista[+c.dataset.i]), t = pop.querySelector('.xlpop-t').value.trim();
    const v = marcados.length === vals.length ? null : marcados;
    F.f = F.f || {}; if(!v && !t) delete F.f[j]; else F.f[j] = { ...(v ? {v} : {}), ...(t ? {t} : {}) };
    fim(); };
}
function extAbasPlanilha(){
  const D = st.ext.D, P = extProcessar(D); let M = null; try{ if(D.lanc.length) M = extMontarModelo(D); }catch(e){}
  const imps = new Map((D.imports||[]).map(x=>[x.id, x]));
  const quando = iso => iso ? new Date(iso).toLocaleString('pt-BR',{dateStyle:'short', timeStyle:'short'}) : '';
  const abas = [];
  abas.push({ id:'log', nome:'Log', cols:[{t:'Data e hora',w:130},{t:'Tipo',w:80},{t:'Arquivo / o que foi feito',w:420},{t:'Banco',w:110},{t:'Período',w:170},{t:'Recebidos',w:80,k:'int'},{t:'Novos',w:70,k:'int'},{t:'Já importados',w:95,k:'int'},{t:'Situação',w:90}],
    rows:(D.imports||[]).map(x=>[quando(x.criado), x.tipo==='extrato'?'Extrato':x.tipo==='planilha'?'Planilha':'Ajuste', x.arquivo||'', (x.banco||'').split(',').map(extNomeBanco).join(', '),
      x.ini ? `${extDataBR(x.ini)} a ${extDataBR(x.fim)}` : '', x.recebidos, x.novos, x.repetidos, x.desfeito ? 'desfeita' : '']), meta:(D.imports||[]).map(x=>x.id), keys:(D.imports||[]).map(x=>x.id) });
  const bancos = [...new Set(D.lanc.map(l=>l.b))];
  for(const b of bancos){
    const ls = D.lanc.filter(l=>l.b===b).sort((x,y)=>y.d.localeCompare(x.d) || x.c.localeCompare(y.c));
    abas.push({ id:'ext_'+b, nome:'Extrato '+extNomeBanco(b), soma:2,
      cols:[{t:'Data',w:88,k:'data'},{t:'Lançamento',w:390},{t:'Valor (R$)',w:110,k:'num'},{t:'Classificação',w:190},{t:'Como foi classificado',w:250},{t:'Linha da DRE',w:200},{t:'Mês',w:48,k:'int'},{t:'Importado por',w:280}],
      rows:ls.map(l=>{ const im = imps.get(l.i);
        return [l.d, l.p, l.v, l.cls || 'A CLASSIFICAR', l.m ? 'ajuste manual' : l.reg ? `regra: "${l.reg.p}"` : 'nenhuma regra pegou', l.cls ? (l.cat===undefined ? '(sem linha da DRE)' : (norm(l.cat) ? l.cat : 'fora da DRE (//)')) : '—',
          +l.d.slice(5,7), im ? `${im.arquivo||''} · ${quando(im.criado)}` : 'antes do log']; }),
      meta:ls.map(l=>l.i||null), alerta:ls.map(l=>!l.cls), keys:ls.map(l=>l.c), ref:ls,
      editar:{ 3:{ lista:'xlClsLista', dica:'classificação (cria uma regra para os próximos meses; deixe vazio para voltar à regra)', salvar:(i, v)=>xlSalvarManual(ls[i], v) } } });
  }
  const usoRegra = new Map(); for(const l of D.lanc) if(l.reg) usoRegra.set(l.reg, (usoRegra.get(l.reg)||0)+1);
  const regras = D.regras.slice().sort((a,b)=>a.b.localeCompare(b.b) || a.o-b.o);
  abas.push({ id:'regras', nome:'REGRAS', cols:[{t:'Banco',w:110},{t:'Ordem',w:60,k:'int'},{t:'Palavra-chave (* = qualquer texto)',w:320},{t:'Classificação',w:220},{t:'Lançamentos que ela pega',w:170,k:'int'}],
    rows:regras.map((r,i)=>[extNomeBanco(r.b), regras.filter(x=>x.b===r.b).indexOf(r)+1, r.p, r.c, usoRegra.get(r)||0]), keys:regras.map(r=>r.b+'|'+r.p), ref:regras,
    editar:{ 1:{ dica:'posição da regra (a 1ª que pegar vale)', salvar:(i, v)=>xlMoverRegra(regras[i], +v) },
             2:{ dica:'palavra-chave (* = qualquer texto)', salvar:(i, v)=>xlMudarRegra(regras[i], { p:v }) },
             3:{ lista:'xlClsLista', dica:'classificação', salvar:(i, v)=>xlMudarRegra(regras[i], { c:v }) } } });
  const porCls = {}; for(const l of D.lanc) if(l.cls){ const k=extChaveClasse(l.cls); const x=porCls[k]=porCls[k]||{n:0,t:0}; x.n++; x.t+=l.v; }
  const classes = [...new Set([...D.depara.map(x=>extChaveClasse(x.c)), ...Object.keys(porCls)])].sort();
  const dpm = new Map(D.depara.map(x=>[extChaveClasse(x.c), x.k]));
  abas.push({ id:'depara', nome:'DEPARA', soma:3, cols:[{t:'Classificação (DE)',w:240},{t:'Linha da DRE (PARA)',w:240},{t:'Lançamentos',w:100,k:'int'},{t:'Total (R$)',w:130,k:'num'}],
    rows:classes.map(c=>[c, dpm.get(c) ?? '(sem linha da DRE)', (porCls[c]||{}).n||0, Math.round(((porCls[c]||{}).t||0)*100)/100]), alerta:classes.map(c=>!dpm.has(c)), keys:classes, ref:classes,
    editar:{ 1:{ lista:'xlDreLista', dica:'linha da DRE (// = fica fora da DRE)', salvar:(i, v)=>xlSalvarDepara(classes[i], v) } } });
  if(M){
    const ano = M.ano, res = {};
    for(const l of D.lanc){ if(+l.d.slice(0,4)!==ano) continue; const k = l.cls ? extChaveClasse(l.cls) : 'A CLASSIFICAR'; (res[k] = res[k] || Array(12).fill(0))[+l.d.slice(5,7)-1] += l.v; }
    const meses = MESES.map(m=>({t:`${m}/${String(ano).slice(2)}`, w:96, k:'num'}));
    const resO = Object.entries(res).sort((a,b)=>a[0].localeCompare(b[0]));
    abas.push({ id:'resumos', nome:'RESUMOS', cols:[{t:'Classificação',w:230},{t:'Linha da DRE',w:200},...meses,{t:'Total',w:110,k:'num'}], keys:resO.map(x=>x[0]),
      rows:resO.map(([k,v])=>[k, k==='A CLASSIFICAR' ? '—' : (dpm.get(k) ?? '(sem linha da DRE)'), ...v.map(x=>Math.round(x*100)/100), Math.round(v.reduce((t,x)=>t+x,0)*100)/100]) });
    abas.push({ id:'dre', nome:'DRE', cols:[{t:`D.R.E ${ano}`,w:260},...meses,{t:'Total',w:110,k:'num'}],
      rows:M.modelo.dre.rows.map(r=>[r.label, ...r.vals.map((x,i)=>i<M.ultimo?Math.round(x*100)/100:null), Math.round(r.vals.slice(0,M.ultimo).reduce((t,x)=>t+x,0)*100)/100]), estilo:M.modelo.dre.rows.map(r=>r.type), keys:M.modelo.dre.rows.map(r=>r.label) });
    const contasS = Object.keys(EXT_CONTAS_ROT).filter(k=>M.modelo.contas[k] && M.modelo.contas[k].some(v=>v!=null && Math.abs(v)>0.005));
    abas.push({ id:'saldos', nome:'Saldos', cols:[{t:'Conta · saldo no fim do mês',w:230},...meses], keys:contasS,
      rows:contasS.map(k=>[extRotuloConta(k, M.modelo.bancos), ...M.modelo.contas[k].map(v=>v==null?null:Math.round(v*100)/100)]) });
  }
  const mesesO = D.meses.slice().sort((a,b)=>a.m.localeCompare(b.m));
  abas.push({ id:'fat', nome:'Faturamento', cols:[{t:'Mês',w:100},{t:'Faturamento bruto (R$)',w:170,k:'num'},{t:'Rendimentos das aplicações (R$)',w:210,k:'num'}],
    rows:mesesO.map(x=>[`${x.m.slice(5)}/${x.m.slice(0,4)}`, x.f, x.r]), keys:mesesO.map(x=>x.m) });
  abas.push({ id:'carteira', nome:'Carteira', soma:4, cols:[{t:'Banco',w:100},{t:'Nome',w:320},{t:'Classificação',w:160},{t:'Vencimento',w:100,k:'data'},{t:'Valor (R$)',w:120,k:'num'}],
    rows:D.carteira.map(x=>[extNomeBanco(x.b), x.n, x.c, x.venc, x.v]), keys:D.carteira.map(x=>[x.b,x.n,x.venc,x.v].join('|')) });
  abas.forEach(a=>{ if(!a.keys) a.keys = a.rows.map((_,i)=>String(i)); });
  return abas;
}
function extAbrirPlanilha(op={}){
  if(!st.ext) return;
  let w = $('xlWin');
  if(!w){ w = document.createElement('div'); w.id='xlWin'; w.className='xlwin'; document.body.append(w);
    w.innerHTML = `<div class="xltop"><div class="xltit"><b id="xlTit"></b><span id="xlSub"></span></div>
      <input type="search" id="xlBusca" placeholder="Procurar nesta aba" autocomplete="off">
      <label class="xlnovo" title="Mostra só os lançamentos da importação selecionada no Log"><input type="checkbox" id="xlSoNovo"> Só a importação selecionada</label>
      <button class="btn sm" id="xlBaixar" type="button">Baixar .xlsx</button><button class="xfech" id="xlFechar" type="button" aria-label="Fechar">×</button></div>
      <div class="xltool" id="xlTool">
        <select id="xlFonte" title="Fonte">${XL_FONTES.map(([v,n])=>`<option value='${v}'>${n}</option>`).join('')}</select>
        <select id="xlTam" title="Tamanho da fonte"><option value="">Tam.</option>${XL_TAM.map(t=>`<option value="${t}">${t}</option>`).join('')}</select>
        <span class="xlsep"></span>
        <button type="button" data-t="b" title="Negrito (Ctrl+B)"><b>N</b></button><button type="button" data-t="i" title="Itálico (Ctrl+I)"><i>I</i></button>
        <button type="button" data-t="u" title="Sublinhado (Ctrl+U)"><u>S</u></button><button type="button" data-t="s" title="Tachado"><s>abc</s></button>
        <span class="xlsep"></span>
        <label class="xlcor" title="Cor do texto"><span class="xlci">A</span><input type="color" id="xlCorT"></label>
        <label class="xlcor fundo" title="Cor da célula (preenchimento)"><span class="xlci">${ICON.bucket||'▧'}</span><input type="color" id="xlCorF"></label>
        <button type="button" id="xlSemCor" title="Tirar cor da célula">Sem cor</button>
        <span class="xlsep"></span>
        <button type="button" data-al="left" title="Alinhar à esquerda">⯇</button><button type="button" data-al="center" title="Centralizar">≡</button><button type="button" data-al="right" title="Alinhar à direita">⯈</button>
        <span class="xlsep"></span>
        <button type="button" id="xlLimparFmt" title="Tirar toda a formatação da seleção">Limpar formatação</button>
        <span class="xlsep"></span>
        <button type="button" id="xlGradeB" class="xltg" title="Mostrar ou esconder as linhas de grade">Linhas de grade</button>
        <button type="button" id="xlFiltroB" class="xltg" title="Liga os filtros no cabeçalho das colunas">Filtros</button>
        <button type="button" id="xlLimparF" hidden>Limpar filtros</button>
        <span class="xlregras" id="xlRegTools" hidden><span class="xlsep"></span>
          <button type="button" id="xlRegNova" class="xltg">+ Nova regra</button><button type="button" id="xlRegSobe" title="Subir a regra (vale antes)">↑ Subir</button>
          <button type="button" id="xlRegDesce" title="Descer a regra">↓ Descer</button><button type="button" id="xlRegDel" title="Excluir a regra selecionada">Excluir regra</button></span>
        <span class="xlselinfo" id="xlSelInfo"></span>
      </div>
      <div class="xlbody" id="xlBody"></div><div class="xlstatus" id="xlStatus"></div><div class="xltabs" id="xlTabs"></div>`;
    $('xlFechar').onclick = () => { w.hidden = true; document.body.classList.remove('xl-aberta'); };
    document.addEventListener('keydown', e=>{ if(e.key==='Escape' && !w.hidden && !document.querySelector('.modal:not([hidden])')) $('xlFechar').click(); });
    $('xlBusca').addEventListener('input', e=>{ XL.busca = norm(e.target.value); xlDesenhar(); });
    $('xlSoNovo').addEventListener('change', e=>{ XL.soNovo = e.target.checked; xlDesenhar(); });
    $('xlBaixar').onclick = xlBaixar;
    $('xlTabs').addEventListener('click', e=>{ const t=e.target.closest('[data-aba]'); if(!t) return; XL.aba = t.dataset.aba; XL.busca=''; $('xlBusca').value=''; XL.soNovo=false; $('xlSoNovo').checked=false; XL.sel=null; xlDesenhar(); });
    const tool = $('xlTool');
    tool.querySelectorAll('[data-t]').forEach(b=>b.onclick = () => { const t = b.dataset.t; xlAplicar({ [t]: !xlEstiloAtivo()[t] }); });
    tool.querySelectorAll('[data-al]').forEach(b=>b.onclick = () => xlAplicar({ a: xlEstiloAtivo().a===b.dataset.al ? null : b.dataset.al }));
    $('xlFonte').onchange = e => xlAplicar({ fn: e.target.value || null });
    $('xlTam').onchange = e => xlAplicar({ fs: e.target.value ? +e.target.value : null });
    $('xlCorT').oninput = e => e.target.parentElement.style.setProperty('--cc', e.target.value);
    $('xlCorF').oninput = e => e.target.parentElement.style.setProperty('--cc', e.target.value);
    $('xlCorT').onchange = e => xlAplicar({ c: e.target.value });
    $('xlCorF').onchange = e => xlAplicar({ f: e.target.value });
    $('xlSemCor').onclick = () => xlAplicar({ f: null });
    $('xlLimparFmt').onclick = () => xlAplicar(null);
    $('xlGradeB').onclick = () => { const F = xlFmtAba(); F.semGrade = !F.semGrade || undefined; xlDesenhar(); xlSalvarFmt(); };
    $('xlFiltroB').onclick = () => { const F = xlFmtAba(); F.filtro = !F.filtro || undefined; XL.sel = null; xlDesenhar(); xlSalvarFmt(); };
    $('xlRegNova').onclick = xlNovaRegra; $('xlRegDel').onclick = xlExcluirRegra;
    $('xlRegSobe').onclick = () => xlSubirRegra(-1); $('xlRegDesce').onclick = () => xlSubirRegra(1);
    $('xlLimparF').onclick = () => { const F = xlFmtAba(); delete F.f; delete F.o; XL.sel = null; xlDesenhar(); xlSalvarFmt(); };
    // teclado: setas movem a seleção (Shift estende), Ctrl+B/I/U formatam, Ctrl+C copia
    document.addEventListener('keydown', e=>{
      if(w.hidden || !XL.sel || e.target.closest('input,select,textarea') || document.querySelector('.modal:not([hidden])')) return;
      const k = e.key.toLowerCase(), aba = xlAbaAtual(); if(!aba) return;
      if((e.ctrlKey || e.metaKey) && ['b','i','u'].includes(k)){ e.preventDefault(); xlAplicar({ [k]: !xlEstiloAtivo()[k] }); return; }
      if((e.ctrlKey || e.metaKey) && k==='c'){ e.preventDefault(); xlCopiar(); return; }
      if((e.ctrlKey || e.metaKey) && k==='v') return;              // o colar é tratado no evento "paste" abaixo
      if(XL.sel.modo==='cel' && aba.editar && aba.editar[XL.sel.j0]){
        if(k==='enter' || k==='f2'){ e.preventDefault(); xlEditar(XL.sel.k0, XL.sel.j0); return; }
        if(e.key.length===1 && !e.ctrlKey && !e.metaKey && !e.altKey){ e.preventDefault(); xlEditar(XL.sel.k0, XL.sel.j0, e.key); return; }
      }
      const mv = { arrowup:[-1,0], arrowdown:[1,0], arrowleft:[0,-1], arrowright:[0,1] }[k]; if(!mv) return;
      e.preventDefault(); const s = XL.sel; if(s.modo!=='cel'){ s.modo='cel'; s.k0 = s.k0||0; s.j0 = s.j0||0; }
      const nk = Math.max(0, Math.min(XL.idx.length-1, (e.shiftKey ? s.k1 : s.k0) + mv[0])), nj = Math.max(0, Math.min(aba.cols.length-1, (e.shiftKey ? s.j1 : s.j0) + mv[1]));
      if(e.shiftKey){ s.k1 = nk; s.j1 = nj; } else XL.sel = { modo:'cel', k0:nk, j0:nj, k1:nk, j1:nj };
      if(XL.repintar) XL.repintar(true); xlBarra();
    });
  }
  XL.abas = extAbasPlanilha(); XL.fmt = st.ext.D.fmt && typeof st.ext.D.fmt === 'object' ? st.ext.D.fmt : {}; XL.sel = null;
  if(op.imp !== undefined) XL.imp = op.imp;
  XL.aba = op.aba || XL.aba || 'log'; if(!XL.abas.some(a=>a.id===XL.aba)) XL.aba = 'log';
  XL.soNovo = !!op.soNovo; $('xlSoNovo').checked = XL.soNovo; XL.busca = ''; $('xlBusca').value = '';
  $('xlTit').textContent = 'Planilha · ' + st.emp.nome;
  const D = st.ext.D; $('xlSub').textContent = `${D.lanc.length.toLocaleString('pt-BR')} lançamentos · ${(D.imports||[]).filter(x=>x.tipo!=='ajuste').length} importação(ões)`;
  w.hidden = false; document.body.classList.add('xl-aberta'); xlDesenhar();
}
function xlDesenhar(){
  const aba = XL.abas.find(a=>a.id===XL.aba); if(!aba) return;
  $('xlTabs').innerHTML = XL.abas.map(a=>`<button type="button" class="xltab${a.id===XL.aba?' on':''}" data-aba="${a.id}">${esc(a.nome)}</button>`).join('');
  $('xlSoNovo').parentElement.style.visibility = aba.id.startsWith('ext_') && XL.imp ? 'visible' : 'hidden';
  const F = (XL.fmt.abas||{})[aba.id] || {};
  if(aba.id==='log'){ xlLog(aba); xlBarra(); return; }
  let idx = aba.rows.map((_,i)=>i);
  if(XL.soNovo && XL.imp && aba.meta) idx = idx.filter(i=>aba.meta[i]===XL.imp);
  if(XL.busca){ const txt = aba.rows.map(r=>norm(r.map(x=>x==null?'':typeof x==='number'?brl2(x):String(x)).join(' '))); idx = idx.filter(i=>txt[i].includes(XL.busca)); }
  idx = xlFiltrar(aba, idx);
  xlGrade($('xlBody'), aba, idx); xlBarra();
  const soma = aba.soma!=null ? idx.reduce((t,i)=>t+(+aba.rows[i][aba.soma]||0),0) : null;
  const nf = F.filtro && F.f ? Object.keys(F.f).length : 0;
  $('xlStatus').textContent = `${idx.length.toLocaleString('pt-BR')} de ${aba.rows.length.toLocaleString('pt-BR')} linha(s)` + (nf ? ` · ${nf} filtro(s) ativo(s)` : '') + (soma!=null ? ` · Soma de "${aba.cols[aba.soma].t}": ${brl(soma)}` : '')
    + (aba.meta && XL.imp && aba.meta.includes(XL.imp) ? ` · em amarelo: lançamentos da importação selecionada no Log` : '')
    + (aba.editar ? ` · dois cliques (ou Enter) para editar: ${Object.entries(aba.editar).map(([j,e])=>`${xlLetra(+j)} (${e.dica.split(' (')[0]})`).join(', ')}` : '');
}
function xlCelula(v, c, css, sel){
  const st = css ? ` style="${css}"` : '', sc = sel ? ' sel' : '';
  if(v==null || v==='') return `<td class="${sc}"${st}></td>`;
  if(c.k==='num'){ const n=+v; return `<td class="n${n<0?' neg':''}${sc}"${st}>${brl2(n)}</td>`; }
  if(c.k==='int') return `<td class="n${sc}"${st}>${(+v).toLocaleString('pt-BR')}</td>`;
  if(c.k==='data') return `<td class="${sc}"${st}>${extDataBR(v)}</td>`;
  return `<td class="${sc}" title="${esc(v)}"${st}>${esc(v)}</td>`;
}
function xlNaSel(k, j){ const s = XL.sel; if(!s) return false;
  if(s.modo==='tudo') return true;
  const dentroK = k >= Math.min(s.k0,s.k1) && k <= Math.max(s.k0,s.k1), dentroJ = j >= Math.min(s.j0,s.j1) && j <= Math.max(s.j0,s.j1);
  return s.modo==='col' ? dentroJ : s.modo==='lin' ? dentroK : dentroK && dentroJ; }
/* ---------- edição pela planilha: regras, de-para e classificação ---------- */
function xlListas(){
  const D = st.ext.D;
  const cls = [...new Set([...D.depara.map(x=>x.c), ...D.regras.map(r=>r.c)].map(extChaveClasse))].sort();
  const dre = [...new Set(D.depara.map(x=>x.k).filter(Boolean)), '//'].sort();
  let dl = $('xlListas'); if(!dl){ dl = document.createElement('div'); dl.id = 'xlListas'; dl.hidden = true; document.body.append(dl); }
  dl.innerHTML = `<datalist id="xlClsLista">${cls.map(c=>`<option value="${esc(c)}">`).join('')}</datalist><datalist id="xlDreLista">${dre.map(c=>`<option value="${esc(c)}">`).join('')}</datalist>`;
}
function xlEditar(k, j, inicial){
  const aba = xlAbaAtual(); if(!aba) return; const ed = aba.editar && aba.editar[j];
  if(!ed){ if(aba.editar) toast('Esta coluna não é editável. Dá para editar: ' + Object.values(aba.editar).map(e=>e.dica.split(' (')[0]).join(', ') + '.'); return; }
  const i = XL.idx[k], tr = document.querySelector(`#xlBody tbody tr[data-k="${k}"]`), td = tr && tr.children[j+1]; if(i==null || !td) return;
  document.querySelectorAll('.xled').forEach(x=>x.remove()); xlListas();
  const r = td.getBoundingClientRect(), orig = aba.rows[i][j] == null ? '' : String(aba.rows[i][j]);
  const inp = document.createElement('input'); inp.className = 'xled'; inp.value = inicial != null ? inicial : (orig==='A CLASSIFICAR' ? '' : orig); inp.title = ed.dica; inp.placeholder = ed.dica;
  if(ed.lista) inp.setAttribute('list', ed.lista);
  const z = xlZ(); Object.assign(inp.style, { left:r.left/z+'px', top:r.top/z+'px', width:Math.max(r.width/z, 260)+'px', height:r.height/z+'px' });
  document.body.append(inp); inp.focus(); if(inicial == null) inp.select();
  let feito = false;
  const sair = async (salvar) => { if(feito) return; feito = true; const v = inp.value.trim(); inp.remove();
    if(!salvar || v === orig) return;
    try{ await ed.salvar(i, v); }catch(err){ falha(err); } };
  inp.addEventListener('keydown', e=>{ e.stopPropagation(); if(e.key==='Enter'){ e.preventDefault(); sair(true); } else if(e.key==='Escape'){ e.preventDefault(); sair(false); } });
  inp.addEventListener('blur', ()=>sair(true));
}
// depois de mudar regra/de-para/classificação: reclassifica tudo e conta o que mudou
function xlRecalcular(antes, msg){
  const sel = XL.sel, aba = XL.aba;
  XL.abas = extAbasPlanilha(); XL.aba = aba; XL.sel = sel;
  const mud = st.ext.D.lanc.filter(l=>antes.get(l.c) !== (l.cls || null)).length;
  xlDesenhar(); XL.sel = sel; if(XL.repintar) XL.repintar(); xlBarra();
  toast(`${msg} · ${mud ? mud.toLocaleString('pt-BR') + ' lançamento(s) mudaram de classificação' : 'nenhum lançamento mudou de classificação'}`);
  try{ desenharExtratos(); }catch(e){} extMarcarDesatualizado();
}
const xlFotoCls = () => new Map(st.ext.D.lanc.map(l=>[l.c, l.cls || null]));
async function xlSalvarRegras(banco, lista, desc){
  const D = st.ext.D, antes = xlFotoCls();
  await extApi('regras', {method:'PUT', body:{ banco, regras:lista.map(r=>({ p:r.p, c:r.c })), log:desc }});
  D.regras = D.regras.filter(r=>r.b!==banco).concat(lista.map((r,n)=>({ b:banco, o:n+1, p:r.p, c:r.c })));
  D.imports = [{ id:'local'+Date.now(), criado:new Date().toISOString(), tipo:'ajuste', arquivo:desc, banco }, ...(D.imports||[])];
  xlRecalcular(antes, desc);
}
const xlRegrasDo = b => st.ext.D.regras.filter(r=>r.b===b).sort((x,y)=>x.o-y.o).map(r=>({ p:r.p, c:r.c }));
const xlPosRegra = r => st.ext.D.regras.filter(x=>x.b===r.b).sort((x,y)=>x.o-y.o).indexOf(r);
async function xlMudarRegra(r, novo){
  const lista = xlRegrasDo(r.b), n = xlPosRegra(r); if(n < 0) return;
  if(novo.c) novo.c = extLimpa(novo.c).toUpperCase();
  if(novo.p === '' || novo.c === '') return toast('A regra precisa de palavra-chave e classificação. Para apagar, use "Excluir regra".');
  const de = lista[n]; lista[n] = { ...de, ...novo };
  await xlSalvarRegras(r.b, lista, novo.p != null ? `Regra editada (${extNomeBanco(r.b)}): "${de.p}" → "${novo.p}"` : `Regra editada (${extNomeBanco(r.b)}): "${de.p}" agora classifica como ${novo.c} (antes ${de.c})`);
}
async function xlMoverRegra(r, pos){
  const lista = xlRegrasDo(r.b), n = xlPosRegra(r); if(n < 0 || !(pos >= 1)) return toast('Informe a posição (1 = primeira).');
  const p = Math.min(lista.length, Math.round(pos)) - 1; if(p === n) return;
  const [x] = lista.splice(n, 1); lista.splice(p, 0, x);
  await xlSalvarRegras(r.b, lista, `Regra "${x.p}" (${extNomeBanco(r.b)}) movida da posição ${n+1} para ${p+1}`);
}
async function xlSalvarDepara(classe, cat){
  if(!cat) return toast('Informe a linha da DRE (ou // para deixar fora da DRE).');
  const D = st.ext.D, antes = xlFotoCls();
  await extApi('depara', {method:'PUT', body:{ classe, categoria:cat }});
  const x = D.depara.find(d=>extChaveClasse(d.c)===classe); if(x) x.k = cat; else D.depara.push({ c:classe, k:cat });
  xlRecalcular(antes, `De-para: ${classe} → ${cat}`);
}
const xlSalvarManual = (l, v) => xlClassificarVarios([[l, v]]);
// classificar pelo site cria uma regra por lançamento (no topo da lista do banco), para os próximos meses já virem classificados;
// vazio tira o ajuste manual. Vários de uma vez (colar com Ctrl+V) salvam tudo junto.
async function xlClassificarVarios(pares){
  const antes = xlFotoCls(), porBanco = {}, limpar = [], manual = []; let n = 0;
  for(const [l, v] of pares){
    const cls = v ? extLimpa(v).toUpperCase() : '';
    if(!cls){ if(l.m){ limpar.push(l.c); l.m = null; } continue; }
    const pad = extSugerirPadrao(l);
    if(pad && extPadrao(pad).test(extTextoRegra(l))){
      const lb = porBanco[l.b] = porBanco[l.b] || { novas:[], vistos:new Set() };
      if(!lb.vistos.has(pad)){ lb.vistos.add(pad); lb.novas.push({ p:pad, c:cls }); }
      if(l.m){ limpar.push(l.c); l.m = null; } n++;
    } else { manual.push([l, cls]); }
  }
  if(limpar.length) await extApi('manual', {method:'PUT', body:{ chaves:limpar, classe:'' }});
  for(const [l, cls] of manual){ await extApi('manual', {method:'PUT', body:{ chaves:[l.c], classe:cls, texto:l.p }}); l.m = cls; }
  const bancos = Object.keys(porBanco);
  if(!bancos.length) return xlRecalcular(antes, manual.length ? `${manual.length} lançamento(s) classificados` : 'Lançamento voltou para a regra');
  for(const b of bancos){
    const lista = xlRegrasDo(b), novas = porBanco[b].novas, pads = new Set(novas.map(x=>x.p));
    const resto = lista.filter(r=>!pads.has(r.p));                       // a mesma regra de novo: vale a classificação nova
    await xlSalvarRegras(b, novas.concat(resto), novas.length===1 ? `Regra criada ao classificar (${extNomeBanco(b)}): "${novas[0].p}" → ${novas[0].c}` : `${novas.length} regras criadas ao classificar (${extNomeBanco(b)})`);
  }
}
// barra de regras (aparece na aba REGRAS)
function xlRegraSel(){ const aba = xlAbaAtual(), s = XL.sel; if(!aba || aba.id!=='regras' || !s || s.modo==='col' || s.modo==='tudo') return null; return aba.ref[XL.idx[Math.min(s.k0,s.k1)]] || null; }
async function xlNovaRegra(){
  document.querySelectorAll('.xlpop').forEach(x=>x.remove()); xlListas();
  const D = st.ext.D, base = xlRegraSel(), bancos = [...new Set([...D.lanc.map(l=>l.b), ...D.regras.map(r=>r.b)])];
  if(!bancos.length) return toast('Importe um extrato ou a planilha de referência primeiro.');
  const pop = document.createElement('div'); pop.className = 'xlpop xlnova';
  pop.innerHTML = `<b>Nova regra</b>
    <label>Banco<select class="xn-b">${bancos.map(b=>`<option value="${b}"${base && base.b===b?' selected':''}>${esc(extNomeBanco(b))}</option>`).join('')}</select></label>
    <label>Palavra-chave <small>(* = qualquer texto)</small><input class="xn-p" placeholder="ex.: Pix*Enviado ou NOME DO FORNECEDOR"></label>
    <label>Classificação<input class="xn-c" list="xlClsLista" placeholder="escolha ou digite uma nova"></label>
    <label>Posição<select class="xn-o"><option value="topo">No topo (vale antes das outras)</option>${base ? `<option value="abaixo" selected>Logo abaixo da selecionada (${xlPosRegra(base)+1})</option>` : ''}<option value="fim">No fim</option></select></label>
    <small class="xn-info"></small>
    <div class="xlpop-b"><button type="button" class="btn sm" data-x>Cancelar</button><button type="button" class="btn sm primary" data-ok>Criar regra</button></div>`;
  document.body.append(pop);
  const r = $('xlRegNova').getBoundingClientRect(); const z = xlZ(); pop.style.width = '300px'; pop.style.left = Math.max(8, Math.min(r.left/z, innerWidth/z - 308)) + 'px'; pop.style.top = (r.bottom/z + 4) + 'px';
  const q = c => pop.querySelector(c), conta = () => { const p = q('.xn-p').value.trim(), b = q('.xn-b').value;
    q('.xn-info').textContent = p ? `Pega ${D.lanc.filter(l=>l.b===b && extPadrao(p).test(extTextoRegra(l))).length.toLocaleString('pt-BR')} lançamento(s) deste banco` : ''; };
  q('.xn-p').oninput = conta; q('.xn-b').onchange = conta; q('.xn-p').focus();
  pop.addEventListener('keydown', e=>{ e.stopPropagation(); if(e.key==='Escape') pop.remove(); if(e.key==='Enter') q('[data-ok]').click(); });
  q('[data-x]').onclick = () => pop.remove();
  q('[data-ok]').onclick = async () => {
    const b = q('.xn-b').value, p = q('.xn-p').value.trim(), c = extLimpa(q('.xn-c').value).toUpperCase(), o = q('.xn-o').value;
    if(!p || !c) return toast('Preencha a palavra-chave e a classificação.');
    const lista = xlRegrasDo(b), pos = o==='topo' ? 0 : o==='fim' ? lista.length : (base && base.b===b ? xlPosRegra(base)+1 : 0);
    lista.splice(pos, 0, { p, c }); pop.remove();
    try{ await xlSalvarRegras(b, lista, `Regra criada (${extNomeBanco(b)}, posição ${pos+1}): "${p}" → ${c}`); }catch(err){ falha(err); }
  };
}
async function xlExcluirRegra(){
  const r = xlRegraSel(); if(!r) return toast('Selecione a regra (clique na linha) primeiro.');
  if(!await confirmar('Excluir esta regra?', `"${r.p}" → ${r.c} (${extNomeBanco(r.b)}). Os lançamentos que ela pegava passam para a próxima regra que servir, ou ficam "A classificar".`, 'Excluir')) return;
  const lista = xlRegrasDo(r.b); lista.splice(xlPosRegra(r), 1);
  try{ XL.sel = null; await xlSalvarRegras(r.b, lista, `Regra excluída (${extNomeBanco(r.b)}): "${r.p}" → ${r.c}`); }catch(err){ falha(err); }
}
async function xlSubirRegra(d){
  const r = xlRegraSel(); if(!r) return toast('Selecione a regra (clique na linha) primeiro.');
  const n = xlPosRegra(r); if(n + d < 0 || n + d >= xlRegrasDo(r.b).length) return;
  try{ await xlMoverRegra(r, n + 1 + d); if(XL.sel){ XL.sel.k0 += d; XL.sel.k1 = XL.sel.k0; XL.repintar && XL.repintar(true); } }catch(err){ falha(err); }
}
function xlCopiar(){
  const aba = xlAbaAtual(), s = XL.sel; if(!aba || !s) return;
  const ks = s.modo==='col' || s.modo==='tudo' ? XL.idx.map((_,k)=>k) : Array.from({length:Math.abs(s.k1-s.k0)+1}, (_,n)=>Math.min(s.k0,s.k1)+n);
  const js = s.modo==='lin' || s.modo==='tudo' ? aba.cols.map((_,j)=>j) : Array.from({length:Math.abs(s.j1-s.j0)+1}, (_,n)=>Math.min(s.j0,s.j1)+n);
  const txt = ks.map(k=>js.map(j=>{ const v = aba.rows[XL.idx[k]][j]; return aba.cols[j].k==='num' && v!=null ? String(v).replace('.', ',') : xlTexto(v, aba.cols[j]); }).join('\t')).join('\n');
  navigator.clipboard.writeText(txt).then(()=>toast(`${ks.length} linha(s) copiadas — cole no Excel`), ()=>toast('Não consegui copiar.'));
}
function xlGrade(box, aba, idx){
  const RH = 26, F = (XL.fmt.abas||{})[aba.id] || {}; XL.idx = idx;
  const filtroCol = j => { if(!F.filtro) return ''; const on = (F.f && F.f[j]) || (F.o && F.o.j===j);
    return `<button type="button" class="xlfb${on?' on':''}" data-fj="${j}" title="Filtrar / ordenar">${F.o && F.o.j===j ? (F.o.d>0?'↑':'↓') : '▾'}</button>`; };
  box.innerHTML = `<div class="xgscroll"><table class="xg${F.semGrade?' semgrade':''}"><colgroup><col style="width:52px">${aba.cols.map(c=>`<col style="width:${c.w}px">`).join('')}</colgroup>
    <thead><tr class="xgl"><th class="xgcanto" title="Selecionar tudo"></th>${aba.cols.map((_,i)=>`<th data-cj="${i}">${xlLetra(i)}</th>`).join('')}</tr>
    <tr class="xgn"><th>1</th>${aba.cols.map((c,j)=>`<th class="${c.k==='num'||c.k==='int'?'n':''}${F.filtro?' comf':''}"><span>${esc(c.t)}</span>${filtroCol(j)}</th>`).join('')}</tr></thead><tbody></tbody></table></div>`;
  const sc = box.querySelector('.xgscroll'), tb = box.querySelector('tbody'), ncol = aba.cols.length + 1, letras = [...box.querySelectorAll('.xgl th[data-cj]')];
  let ultimo = '';
  const pintar = (forca) => {
    const ini = Math.max(0, Math.floor(sc.scrollTop/RH) - 15), fim = Math.min(idx.length, ini + Math.ceil(sc.clientHeight/RH) + 30), chave = ini+':'+fim;
    if(chave === ultimo && !forca) return; ultimo = chave;
    let h = ini ? `<tr style="height:${ini*RH}px"><td colspan="${ncol}"></td></tr>` : '';
    for(let k=ini; k<fim; k++){ const i = idx[k], r = aba.rows[i];
      const cls = [aba.meta && XL.imp && aba.meta[i]===XL.imp ? 'novo' : '', aba.alerta && aba.alerta[i] ? 'alerta' : '', aba.estilo && aba.estilo[i]!=='sub' && aba.estilo[i]!=='sub2' ? 'dre-total' : ''].join(' ');
      const linSel = XL.sel && XL.sel.modo==='lin' && xlNaSel(k, 0);
      h += `<tr class="${cls}" data-k="${k}"><th class="${linSel?'sel':''}">${i+2}</th>${r.map((v,j)=>xlCelula(v, aba.cols[j], xlCss(xlEstilo(aba, i, j)), xlNaSel(k, j))).join('')}</tr>`; }
    if(fim < idx.length) h += `<tr style="height:${(idx.length-fim)*RH}px"><td colspan="${ncol}"></td></tr>`;
    tb.innerHTML = h || `<tr><td colspan="${ncol}" class="xlvazio">Nada para mostrar${F.filtro && F.f && Object.keys(F.f).length ? ' com esses filtros' : ''}.</td></tr>`;
    letras.forEach((th,j)=>th.classList.toggle('sel', !!XL.sel && (XL.sel.modo==='col' || XL.sel.modo==='tudo') && xlNaSel(0, j)));
  };
  XL.repintar = (rolar) => { if(rolar && XL.sel){ const k = XL.sel.k1 ?? XL.sel.k0, top = k*RH, vis = sc.clientHeight - 2*RH - 4;
      if(top < sc.scrollTop) sc.scrollTop = top; else if(top > sc.scrollTop + vis) sc.scrollTop = top - vis; }
    pintar(true); };
  sc.addEventListener('scroll', ()=>requestAnimationFrame(()=>pintar()));
  // seleção com o mouse: clicar/arrastar nas células, letra = coluna, número = linha, canto = tudo
  let arrasta = false;
  const posCel = el => { const td = el.closest('tbody td, tbody th'); if(!td) return null; const tr = td.parentElement; if(tr.dataset.k==null) return null;
    return { k:+tr.dataset.k, j: td.cellIndex - 1 }; };
  sc.addEventListener('mousedown', e=>{
    if(e.button!==0) return;
    const fb = e.target.closest('[data-fj]'); if(fb){ e.preventDefault(); xlAbrirFiltro(+fb.dataset.fj, fb); return; }
    if(e.target.closest('.xgcanto')){ XL.sel = { modo:'tudo', k0:0, j0:0, k1:0, j1:0 }; pintar(true); xlBarra(); return; }
    const cj = e.target.closest('[data-cj]');
    if(cj){ e.preventDefault(); const j = +cj.dataset.cj;
      XL.sel = e.shiftKey && XL.sel && XL.sel.modo==='col' ? { ...XL.sel, j1:j } : { modo:'col', k0:0, k1:0, j0:j, j1:j }; arrasta = 'col'; pintar(true); xlBarra(); return; }
    const p = posCel(e.target); if(!p) return; e.preventDefault();
    if(p.j < 0){ XL.sel = e.shiftKey && XL.sel && XL.sel.modo==='lin' ? { ...XL.sel, k1:p.k } : { modo:'lin', k0:p.k, k1:p.k, j0:0, j1:0 }; arrasta = 'lin'; }
    else { XL.sel = e.shiftKey && XL.sel && XL.sel.modo==='cel' ? { ...XL.sel, k1:p.k, j1:p.j } : { modo:'cel', k0:p.k, j0:p.j, k1:p.k, j1:p.j }; arrasta = 'cel'; }
    pintar(true); xlBarra();
    // dois cliques numa célula editável abre a edição (a tabela é redesenhada a cada clique, então não dá para usar o dblclick)
    if(e.detail === 2 && p.j >= 0 && !e.shiftKey){ arrasta = false; xlEditar(p.k, p.j); }
  });
  sc.addEventListener('mouseover', e=>{
    if(!arrasta || !XL.sel) return;
    if(arrasta==='col'){ const cj = e.target.closest('[data-cj]'); if(cj && +cj.dataset.cj !== XL.sel.j1){ XL.sel.j1 = +cj.dataset.cj; pintar(true); xlBarra(); } return; }
    const p = posCel(e.target); if(!p) return;
    if(arrasta==='lin'){ if(p.k !== XL.sel.k1){ XL.sel.k1 = p.k; pintar(true); xlBarra(); } }
    else if(p.j >= 0 && (p.k !== XL.sel.k1 || p.j !== XL.sel.j1)){ XL.sel.k1 = p.k; XL.sel.j1 = p.j; pintar(true); xlBarra(); }
  });
  window.addEventListener('mouseup', ()=>{ arrasta = false; });
  pintar();
  new ResizeObserver(()=>{ ultimo=''; pintar(); }).observe(sc);
}
// aba Log: lista de importações/ajustes e o detalhe da selecionada (o que subiu e o efeito no painel)
function xlLog(aba){
  const D = st.ext.D, imps = D.imports || [], sel = imps.find(x=>x.id===XL.imp);
  const tipoTag = x => `<span class="xltag ${x.tipo}">${x.tipo==='extrato'?'Extrato':x.tipo==='planilha'?'Planilha':'Ajuste'}</span>`;
  const quando = iso => new Date(iso).toLocaleString('pt-BR',{dateStyle:'short', timeStyle:'short'});
  const mesN = (ano, m) => `${MESES[m-1]}/${String(ano||'').slice(2)}`;
  let det = '';
  if(sel){
    const d = sel.detalhe || {}, banco = (sel.banco||'').split(',').filter(Boolean);
    const tab = (cab, linhas) => linhas.length ? `<table class="xlmini"><tr>${cab.map(c=>`<th>${c}</th>`).join('')}</tr>${linhas.join('')}</table>` : '<div class="xlvazio">Nada mudou.</div>';
    const dif = (a, b) => { const x = (b||0) - (a||0); return `<td class="n ${x<0?'neg':'pos'}">${x>0?'+':''}${brl2(x)}</td>`; };
    det = `<div class="xldet"><div class="xldh"><div>${tipoTag(sel)} <b>${esc(sel.arquivo||'')}</b>${sel.desfeito?' <span class="xltag desfeito">desfeita</span>':''}
        <div class="xldm">${quando(sel.criado)}${banco.length?' · '+banco.map(extNomeBanco).join(', '):''}${sel.ini?` · lançamentos de ${extDataBR(sel.ini)} a ${extDataBR(sel.fim)}`:''}</div></div>
        <div class="xldacts">${sel.tipo==='extrato' && !sel.desfeito && sel.novos ? `<button class="btn sm primary" type="button" id="xlVerNovos">Ver os ${sel.novos} lançamento(s) na aba Extrato ${esc(extNomeBanco(banco[0]))}</button>` : ''}
        ${sel.tipo!=='ajuste' && !sel.desfeito && sel.novos ? `<button class="btn sm danger" type="button" id="xlDesfazer">Desfazer importação</button>` : ''}</div></div>`
      + (sel.tipo!=='ajuste' ? `<div class="xlnums"><div><b>${(sel.recebidos||0).toLocaleString('pt-BR')}</b><span>lançamentos no arquivo</span></div><div><b class="pos">${(sel.novos||0).toLocaleString('pt-BR')}</b><span>novos (subiram)</span></div><div><b>${(sel.repetidos||0).toLocaleString('pt-BR')}</b><span>já estavam importados</span></div></div>` : '')
      + (sel.tipo==='extrato' ? `<div class="xlcols"><div><h4>O que subiu, por classificação</h4>${tab(['Classificação','Linha da DRE','Lanç.','Total (R$)'], (d.porClasse||[]).map(x=>`<tr class="${x.classe==='A CLASSIFICAR'?'alerta':''}"><td>${esc(x.classe)}</td><td>${esc(x.cat)}</td><td class="n">${x.n}</td><td class="n ${x.total<0?'neg':''}">${brl2(x.total)}</td></tr>`))}</div>
          <div><h4>Efeito no painel ${d.ano?'('+d.ano+')':''}</h4>${tab(['Linha da DRE','Mês','Antes','Depois','Diferença'], (d.dre||[]).map(([l,m,a,b])=>`<tr><td>${esc(l)}</td><td>${mesN(d.ano,m)}</td><td class="n">${brl2(a)}</td><td class="n">${brl2(b)}</td>${dif(a,b)}</tr>`))}
          ${(d.saldos||[]).length ? `<h4 style="margin-top:12px">Saldos no fim do mês</h4>${tab(['Conta','Mês','Antes','Depois','Diferença'], d.saldos.map(([l,m,a,b])=>`<tr><td>${esc(l)}</td><td>${mesN(d.ano,m)}</td><td class="n">${a==null?'—':brl2(a)}</td><td class="n">${brl2(b)}</td>${a==null?'<td></td>':dif(a,b)}</tr>`))}` : ''}</div></div>` : '')
      + (sel.tipo==='planilha' && d.abas ? `<div class="xldm" style="margin-top:8px">Abas lidas: ${d.abas.map(a=>`${esc(a.nome)} (${a.linhas})`).join(', ')} · ${d.regras} regras · ${d.depara} classificações · ${d.saldos} saldos · ${d.meses} meses de faturamento</div>` : '')
      + `</div>`;
  }
  $('xlBody').innerHTML = `<div class="xllog">${det}<div class="xglog"></div></div>`;
  xlGrade($('xlBody').querySelector('.xglog'), aba, xlFiltrar(aba, aba.rows.map((_,i)=>i)));
  $('xlBody').querySelector('.xglog').addEventListener('click', e=>{ const tr = e.target.closest('tbody tr'); if(!tr) return; const n = +(tr.querySelector('th')||{}).textContent - 2; if(!(n>=0) || !aba.meta[n] || aba.meta[n]===XL.imp) return; XL.imp = aba.meta[n]; const sel = XL.sel; xlDesenhar(); XL.sel = sel; if(XL.repintar) XL.repintar(); xlBarra(); });
  $('xlStatus').textContent = `${imps.length} registro(s) no log · clique numa linha para ver o detalhe`;
  if(sel){ const v = $('xlVerNovos'); if(v) v.onclick = () => { XL.aba = 'ext_'+(sel.banco||'').split(',')[0]; XL.soNovo = true; $('xlSoNovo').checked = true; xlDesenhar(); };
    const u = $('xlDesfazer'); if(u) u.onclick = async () => {
      if(!await confirmar('Desfazer esta importação?', `Os ${sel.novos} lançamento(s) que vieram de "${sel.arquivo}" saem da planilha e do painel. Dá para importar de novo depois.`, 'Desfazer')) return;
      u.disabled = true; u.textContent = 'Desfazendo…';
      try{ const r = await extApi('desfazer', {method:'POST', body:{ id:sel.id }});
        await carregarExtratos(); extAbrirPlanilha({ aba:'log', imp:sel.id });
        const msg = `Importação desfeita: ${r.removidos} lançamento(s) removidos${r.saldos ? ` e ${r.saldos} saldo(s) voltaram ao valor anterior` : ''}`;
        if(st.ext.D.lanc.length && await extGerarPainel(true)) toast(msg + ' · painel atualizado');
        else { toast(msg + ' · clique em "Atualizar painel" para publicar'); extMarcarDesatualizado(); } }
      catch(err){ u.disabled = false; u.textContent = 'Desfazer importação'; falha(err); } }; }
}
// SheetJS comum não grava cores/fontes; para isso usa o xlsx-js-style (carregado só na hora de baixar)
async function carregarXLSXEstilo(){
  if(window.XLSXS) return window.XLSXS;
  await carregarXLSX(); const antes = window.XLSX;
  await new Promise((ok, erro)=>{ const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js'; s.onload = ok; s.onerror = erro; document.head.append(s); });
  window.XLSXS = window.XLSX; window.XLSX = antes; return window.XLSXS;
}
const xlRgb = c => XL_COR.test(c||'') ? c.slice(1).toUpperCase() : null;
function xlEstiloXlsx(s, cab){
  if(!s && !cab) return null;
  s = s || {}; const font = {}, o = {};
  if(s.b || cab) font.bold = s.b !== false; if(s.i) font.italic = true; if(s.u) font.underline = true; if(s.s) font.strike = true;
  if(xlRgb(s.c)) font.color = { rgb: xlRgb(s.c) };
  if(s.fn){ const f = XL_FONTES.find(x=>x[0]===s.fn); if(f && f[0]) font.name = f[1]; }
  if(XL_TAM.includes(+s.fs)) font.sz = Math.round(+s.fs * 0.75 * 2) / 2;
  if(Object.keys(font).length) o.font = font;
  const fill = xlRgb(s.f) || (cab ? 'F1F1F3' : null); if(fill) o.fill = { patternType:'solid', fgColor:{ rgb: fill } };
  if(['left','center','right'].includes(s.a)) o.alignment = { horizontal: s.a };
  return Object.keys(o).length ? o : null;
}
async function xlBaixar(){
  try{
    let X = null; try{ X = await carregarXLSXEstilo(); }catch(e){ await carregarXLSX(); }
    const comEstilo = !!X; const XLSX = X || window.XLSX;
    const wb = XLSX.utils.book_new();
    for(const a of XL.abas){
      const dados = [a.cols.map(c=>c.t), ...a.rows.map(r=>r.map((v,j)=>a.cols[j].k==='data' && v ? new Date(+v.slice(0,4), +v.slice(5,7)-1, +v.slice(8,10)) : v))];
      const ws = XLSX.utils.aoa_to_sheet(dados, {cellDates:true});
      const F = (XL.fmt.abas||{})[a.id] || {};
      a.cols.forEach((c,j)=>{
        if(comEstilo){ const h = ws[XLSX.utils.encode_cell({r:0,c:j})]; if(h) h.s = xlEstiloXlsx(F.c && F.c[j], true); }
        for(let i=1;i<dados.length;i++){ const cel = ws[XLSX.utils.encode_cell({r:i,c:j})]; if(!cel) continue;
          const z = c.k==='num' ? '#,##0.00;[Red]-#,##0.00' : c.k==='data' ? 'dd/mm/yyyy' : null; if(z) cel.z = z;
          if(comEstilo){ const s = xlEstiloXlsx(xlEstilo(a, i-1, j)); if(s || z) cel.s = { ...(s||{}), ...(z ? { numFmt:z } : {}) }; } } });
      if(F.semGrade) ws['!views'] = [{ showGridLines:false }];
      ws['!cols'] = a.cols.map(c=>({ wch: Math.max(8, Math.round(c.w/7)) }));
      if(dados.length > 1) ws['!autofilter'] = { ref: XLSX.utils.encode_range({s:{r:0,c:0}, e:{r:dados.length-1, c:a.cols.length-1}}) };
      XLSX.utils.book_append_sheet(wb, ws, a.nome.slice(0,31));
    }
    XLSX.writeFile(wb, `Planilha ${st.emp.nome} ${hojeISO()}.xlsx`);
  }catch(err){ falha(err); }
}
$('bExtAbrir').onclick = () => extAbrirPlanilha({ aba:'log' });

/* ---------- consolidado das aplicações (colar do Excel) ---------- */
// Sicredi: data · movimento · valor. Aplicações e rendimentos somam; resgates e encargos (IRRF, IOF) subtraem.
function consLerSicredi(txt){
  const linhas = [], erros = [];
  let anterior = null, atual = null;
  for(const bruta of String(txt||'').split(/\r?\n/)){
    const l = bruta.trim(); if(!l) continue;
    const c = l.split(/\t|;|\s{2,}/).map(x=>x.trim().replace(/^R\$\s*/,'')).filter(Boolean);
    const iD = c.findIndex(x=>extData(x)); const d = iD>=0 ? extData(c[iD]) : null;
    const nums = c.map((x,i)=>i!==iD && /^[-+(]?\s*[\d.]+,\d{1,2}\)?\s*[DC]?$/i.test(x) ? i : -1).filter(i=>i>=0);
    const iV = nums.length ? nums[0] : -1; const v = iV>=0 ? extNum(c[iV].replace(/[()DC\s]/gi,'')) : NaN;
    const mov = c.filter((_,i)=>i!==iD && i!==iV && !nums.includes(i)).join(' ');
    if(!d || isNaN(v) || !mov){ if(!/^data\b/i.test(l)) erros.push(l); continue; }
    const n = norm(mov);
    if(n.startsWith('saldo anterior')){ anterior = { d, v }; continue; }
    if(n.startsWith('saldo atual') || n.startsWith('saldo final')){ atual = { d, v }; continue; }
    const tipo = n.startsWith('resgate') ? 'resgate' : n.startsWith('aplica') ? 'aplicacao' : n.startsWith('rendimento') ? 'rendimento'
      : n.includes('irrf') ? 'irrf' : n.includes('iof') ? 'iof' : null;
    if(!tipo){ erros.push(l); continue; }
    linhas.push({ d, mov, tipo, v:Math.abs(v), sinal: tipo==='aplicacao' || tipo==='rendimento' ? 1 : -1 });
  }
  return { linhas, anterior, atual, erros };
}
let CONS = null;
function consMostrar(){
  const txt = $('consTxt').value; CONS = null; $('bConsSalvar').disabled = true;
  if(!txt.trim()){ $('consPrev').innerHTML = ''; $('consInfo').textContent = ''; return; }
  const R = consLerSicredi(txt);
  if(!R.linhas.length && !R.anterior){ $('consPrev').innerHTML = ''; $('consInfo').textContent = 'Não reconheci as linhas. Cole data · movimento · valor.'; return; }
  const tot = { aplicacao:0, resgate:0, rendimento:0, irrf:0, iof:0 };
  let s = R.anterior ? R.anterior.v : 0;
  const rows = R.linhas.sort((a,b)=>a.d.localeCompare(b.d)).map(x=>{ tot[x.tipo] += x.v; s += x.sinal*x.v; return { ...x, saldo:s }; });
  const calc = Math.round(s*100)/100, bate = R.atual ? Math.abs(calc - R.atual.v) < 0.015 : null;
  const box = (t,v,cls='') => `<div><span>${t}</span><b class="${cls}">${brl(v)}</b></div>`;
  $('consPrev').innerHTML = `<div class="consres">
      ${box('Saldo anterior'+(R.anterior?' ('+extDataBR(R.anterior.d)+')':''), R.anterior?R.anterior.v:0)}
      ${box('Aplicações', tot.aplicacao)}${box('Resgates', -tot.resgate)}${box('Rendimentos', tot.rendimento)}
      ${box('IRRF', -tot.irrf)}${box('IOF', -tot.iof)}${box('Rendimento líquido', tot.rendimento-tot.irrf-tot.iof)}
      ${box('Saldo atual'+(R.atual?' ('+extDataBR(R.atual.d)+')':' (calculado)'), R.atual?R.atual.v:calc)}</div>
    <div class="constab"><table class="ctab extt"><thead><tr><th>Data</th><th>Movimento</th><th class="cv2">Valor (R$)</th><th class="cv2">Saldo (R$)</th></tr></thead><tbody>
      ${R.anterior ? `<tr><td>${extDataBR(R.anterior.d)}</td><td><b>Saldo anterior</b></td><td></td><td class="cv2"><b>${brl2(R.anterior.v)}</b></td></tr>` : ''}
      ${rows.map(x=>`<tr><td>${extDataBR(x.d)}</td><td>${esc(x.mov)}</td><td class="cv2 ${x.sinal>0?'e':'s'}">${x.sinal>0?'+':'−'}${brl2(x.v)}</td><td class="cv2">${brl2(x.saldo)}</td></tr>`).join('')}
      ${R.atual ? `<tr><td>${extDataBR(R.atual.d)}</td><td><b>Saldo atual</b></td><td></td><td class="cv2"><b>${brl2(R.atual.v)}</b></td></tr>` : ''}
    </tbody></table></div>`;
  $('consInfo').innerHTML = (bate===true ? '<span class="consok">✓ Conferido: o saldo calculado bate com o saldo atual.</span>'
    : bate===false ? `<span class="consnok">Atenção: pelas linhas o saldo dá ${brl(calc)}, mas o saldo atual informado é ${brl(R.atual.v)}.</span>` : '')
    + (R.erros.length ? ` · ${R.erros.length} linha(s) ignorada(s)` : '');
  if(!R.anterior) $('consInfo').innerHTML += ' · falta a linha "Saldo Anterior"';
  CONS = { ...R, rows, tot, calc };
  $('bConsSalvar').disabled = !R.anterior;
}
// colar do Excel: o usuário copia as células e cola na área (Ctrl+V); o texto vem separado por tabulação
$('consCola').addEventListener('click', ()=>$('consCola').focus());
$('consCola').addEventListener('paste', e=>{ e.preventDefault(); const t = (e.clipboardData || window.clipboardData).getData('text/plain');
  $('consTxt').value = t; consMostrar(); const ok = !!CONS;
  $('consCola').classList.toggle('ok', ok);
  $('consCola').querySelector('b').textContent = ok ? `Colado: ${CONS.rows.length} movimento(s). Para trocar, cole de novo.` : 'Não reconheci o que foi colado. Copie as linhas do consolidado e cole de novo.'; });
document.addEventListener('paste', e=>{ const box = $('consBox'); if(!box || !box.classList.contains('ferr-on') || e.target.closest('input,textarea,[contenteditable]') || e.target===$('consCola')) return;
  $('consCola').focus(); $('consCola').dispatchEvent(new ClipboardEvent('paste', { clipboardData: e.clipboardData })); e.preventDefault(); });
$('bConsSalvar').onclick = async () => {
  if(!CONS || !st.ext) return; const R = CONS, conta = 'sicredi_aplic';
  // saldo da aplicação dia a dia (o do fim de cada dia com movimento), mais o anterior e o atual
  const porDia = new Map(); porDia.set(R.anterior.d, R.anterior.v);
  for(const x of R.rows) porDia.set(x.d, Math.round(x.saldo*100)/100);
  if(R.atual){ const ult = R.rows.length ? R.rows[R.rows.length-1].d : R.anterior.d; porDia.set(ult, R.atual.v); porDia.set(R.atual.d, R.atual.v); }
  const saldos = [...porDia].map(([d,s])=>({ conta, d, s, o:'consolidado' }));
  // rendimento líquido por mês
  const porMes = {}; for(const x of R.rows){ const m = x.d.slice(0,7); porMes[m] = porMes[m] || { rend:0, irrf:0, iof:0, apl:0, resg:0 };
    if(x.tipo==='rendimento') porMes[m].rend += x.v; if(x.tipo==='irrf') porMes[m].irrf += x.v; if(x.tipo==='iof') porMes[m].iof += x.v;
    if(x.tipo==='aplicacao') porMes[m].apl += x.v; if(x.tipo==='resgate') porMes[m].resg += x.v; }
  $('bConsSalvar').disabled = true;
  try{
    const D = st.ext.D;
    await extApi('lancamentos', {method:'POST', body:{ itens:[], saldos, log:{ tipo:'extrato', arquivo:'Consolidado Sicredi (colado)', banco:'sicredi',
      detalhe:{ consolidado:true, anterior:R.anterior, atual:R.atual, totais:R.tot, meses:porMes, nSaldos:saldos.length, confere:R.atual ? Math.abs(R.calc - R.atual.v) < 0.015 : null, movs:R.rows.map(x=>[x.d, x.mov, x.sinal*x.v]) } } }});
    for(const [m, x] of Object.entries(porMes)){
      const liq = Math.round((x.rend - x.irrf - x.iof)*100)/100, atualM = D.meses.find(y=>y.m===m);
      await extApi('mes', {method:'PUT', body:{ mes:m, faturamento: atualM && atualM.f!=null ? atualM.f : '', rendimento:liq, semLog:true }});
      if(atualM) atualM.r = liq; else D.meses.push({ m, f:null, r:liq });
    }
    D.saldos = D.saldos.filter(s=>!(s.conta===conta && porDia.has(s.d))).concat(saldos);
    toast(`Consolidado salvo: ${saldos.length} saldo(s) da aplicação Sicredi e rendimento de ${Object.keys(porMes).length} mês(es)`);
    $('consTxt').value = ''; consMostrar(); $('consCola').classList.remove('ok'); $('consCola').querySelector('b').textContent = 'Clique aqui e cole (Ctrl+V)';
    await carregarExtratos(); await extGerarPainel(true);
  }catch(err){ falha(err); $('bConsSalvar').disabled = false; }
};

// relatório do consolidado: o último envio (quando e o que subiu) e o histórico
function consRelatorio(){
  const el = $('consRel'); if(!el || !st.ext) return;
  const envios = (st.ext.D.imports || []).filter(x=>x.detalhe && x.detalhe.consolidado);
  if(!envios.length){ el.innerHTML = '<div class="consvazio">Nenhum consolidado enviado ainda.</div>'; return; }
  const quando = iso => new Date(iso).toLocaleString('pt-BR',{dateStyle:'short', timeStyle:'short'});
  const dias = iso => { const n = Math.floor((Date.now() - new Date(iso)) / 864e5); return n<=0 ? 'hoje' : n===1 ? 'ontem' : `há ${n} dias`; };
  const u = envios.find(x=>!x.desfeito) || envios[0], d = u.detalhe, t = d.totais || {};
  const mesN = m => `${MESES[+m.slice(5)-1]}/${m.slice(0,4)}`;
  const box = (l,v) => `<div><span>${l}</span><b>${brl(v||0)}</b></div>`;
  el.innerHTML = `<div class="consrelh"><h4>Último consolidado enviado</h4>
      <span class="${u.desfeito?'consnok':''}">${quando(u.criado)} · ${dias(u.criado)}${u.desfeito ? ' · desfeito' : ''}</span></div>
    <div class="xldm">Período: ${d.anterior ? extDataBR(d.anterior.d) : '—'} a ${d.atual ? extDataBR(d.atual.d) : '—'} · ${d.nSaldos != null ? d.nSaldos + ' saldo(s) diário(s) gravado(s) na aplicação Sicredi' : 'saldos diários da aplicação Sicredi'}
      ${d.confere===true ? ' · <span class="consok">✓ saldo conferido</span>' : d.confere===false ? ' · <span class="consnok">saldo não bateu</span>' : ''}</div>
    <div class="consres">${box('Saldo anterior', d.anterior && d.anterior.v)}${box('Aplicações', t.aplicacao)}${box('Resgates', -(t.resgate||0))}${box('Rendimentos', t.rendimento)}
      ${box('IRRF', -(t.irrf||0))}${box('IOF', -(t.iof||0))}${box('Rendimento líquido', (t.rendimento||0)-(t.irrf||0)-(t.iof||0))}${box('Saldo atual', d.atual && d.atual.v)}</div>
    ${d.meses ? `<div class="xldm"><b>Entrou no painel:</b> ${Object.entries(d.meses).map(([m,x])=>`${mesN(m)}: rendimento líquido ${brl(x.rend-x.irrf-x.iof)} (em "Rendimentos das aplicações")`).join(' · ')}; saldo da aplicação Sicredi dia a dia até ${d.atual ? brl(d.atual.v) : '—'}.</div>` : ''}
    ${d.movs && d.movs.length ? `<details class="extsec"><summary>Movimentos enviados (${d.movs.length})</summary><div class="constab"><table class="ctab extt"><thead><tr><th>Data</th><th>Movimento</th><th class="cv2">Valor (R$)</th></tr></thead><tbody>
      ${d.movs.map(([dt,mv,v])=>`<tr><td>${extDataBR(dt)}</td><td>${esc(mv)}</td><td class="cv2 ${v>=0?'e':'s'}">${v>=0?'+':'−'}${brl2(Math.abs(v))}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
    ${envios.length > 1 ? `<details class="extsec"><summary>Envios anteriores (${envios.length - 1})</summary><table class="ctab extt"><thead><tr><th>Enviado em</th><th>Período</th><th class="cv2">Saldo atual</th><th class="cv2">Rend. líquido</th><th></th></tr></thead><tbody>
      ${envios.filter(x=>x!==u).map(x=>{ const y = x.detalhe, tt = y.totais || {}; return `<tr><td>${quando(x.criado)}</td><td>${y.anterior?extDataBR(y.anterior.d):'—'} a ${y.atual?extDataBR(y.atual.d):'—'}</td><td class="cv2">${y.atual?brl2(y.atual.v):'—'}</td><td class="cv2">${brl2((tt.rendimento||0)-(tt.irrf||0)-(tt.iof||0))}</td><td>${x.desfeito?'desfeito':''}</td></tr>`; }).join('')}</tbody></table></details>` : ''}
    ${!u.desfeito ? `<div class="mact" style="margin-top:6px"><button class="btn sm danger" type="button" id="bConsDesfazer">Desfazer este envio</button></div>` : ''}`;
  const b = $('bConsDesfazer'); if(b) b.onclick = async () => {
    if(!await confirmar('Desfazer o último consolidado?', 'Os saldos da aplicação Sicredi voltam ao que eram antes deste envio. O rendimento do mês na tela de Faturamento não muda: ajuste lá se precisar.', 'Desfazer')) return;
    b.disabled = true;
    try{ await extApi('desfazer', {method:'POST', body:{ id:u.id }}); toast('Consolidado desfeito'); await carregarExtratos(); await extGerarPainel(true); }
    catch(err){ b.disabled = false; falha(err); } };
}

// colar (Ctrl+V) na planilha embutida: um valor vai para todas as células selecionadas; um bloco copiado do Excel cai a partir da célula ativa
document.addEventListener('paste', async e=>{
  const w = $('xlWin'); if(!w || w.hidden || !XL.sel || (e.target.closest && e.target.closest('input,textarea,select')) || document.querySelector('.modal:not([hidden])')) return;
  const aba = xlAbaAtual(); if(!aba || !aba.editar) return;
  const txt = (e.clipboardData || window.clipboardData).getData('text/plain'); if(txt == null) return;
  e.preventDefault();
  const grade = txt.replace(/\r/g,'').replace(/\n$/,'').split('\n').map(l=>l.split('\t').map(x=>x.trim()));
  const s = XL.sel, alvos = [];
  const ks = s.modo==='col' || s.modo==='tudo' ? XL.idx.map((_,k)=>k) : Array.from({length:Math.abs(s.k1-s.k0)+1}, (_,n)=>Math.min(s.k0,s.k1)+n);
  const js = s.modo==='lin' || s.modo==='tudo' ? aba.cols.map((_,j)=>j) : Array.from({length:Math.abs(s.j1-s.j0)+1}, (_,n)=>Math.min(s.j0,s.j1)+n);
  if(grade.length===1 && grade[0].length===1){ for(const k of ks) for(const j of js) alvos.push([k, j, grade[0][0]]); }
  else { const k0 = Math.min(...ks), j0 = Math.min(...js); grade.forEach((lin, a)=>lin.forEach((v, b)=>alvos.push([k0+a, j0+b, v]))); }
  const ok = alvos.filter(([k, j])=>aba.editar[j] && XL.idx[k]!=null);
  if(!ok.length) return toast('Essas colunas não são editáveis. Cole na coluna de classificação (ou nas editáveis da aba).');
  if(ok.length > 2000) return toast('Muitas células de uma vez (máx. 2.000).');
  try{
    if(aba.id.startsWith('ext_') && ok.every(([,j])=>j===3)){ await xlClassificarVarios(ok.map(([k,,v])=>[aba.ref[XL.idx[k]], v])); }
    else { for(const [k, j, v] of ok){ const atual = aba.rows[XL.idx[k]][j]; if(String(atual??'')===v) continue; await aba.editar[j].salvar(XL.idx[k], v); }
      toast(`${ok.length} célula(s) coladas`); }
  }catch(err){ falha(err); }
});
