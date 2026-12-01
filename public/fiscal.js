/* Setor fiscal (só o consultor): parcelamentos, fechamento fiscal e obrigações acessórias.
   Cada controle é uma planilha do Excel/SharePoint. Ela é lida aqui no navegador (todas as abas visíveis),
   vira uma tabela com busca, filtros e destaque de situação, e o servidor guarda as versões enviadas.
   A versão atual pode ser editada direto aqui (status, responsáveis, qualquer célula, empresas, meses e colunas):
   assim a planilha só precisa ser importada uma vez. */
const FIS_TIPOS = {
  parcelamento: { nome:'Parcelamentos', ic:'coin', cor:'#902884', desc:'Parcelamentos em andamento, parcelas pagas e em aberto.' },
  fechamento:   { nome:'Fechamento fiscal', ic:'check', cor:'#566BAF', desc:'Andamento do fechamento fiscal de cada empresa no mês.' },
  obrigacoes:   { nome:'Obrigações acessórias', ic:'doc', cor:'#0F7C86', desc:'Declarações e obrigações acessórias: o que foi entregue e o que falta.' },
  iss:          { nome:'Guias de ISS', ic:'coin', cor:'#D9661F', desc:'Guias de ISS de cada empresa no mês: o que já foi enviado e o que falta.' },
};
const fs = { tipo:'', resumos:null, dados:{}, verId:{}, aba:{}, q:'', emp:'', resp:'', sv:'', cls:'', ocupado:false, salvando:0, erroSalvar:false, colf:{}, ord:null };
const fisLimparFiltros = () => { fs.q=''; fs.emp=''; fs.resp=''; fs.sv=''; fs.cls=''; fs.colf={}; fs.ord=null; };
const fisTemFiltro = () => !!(fs.q||fs.emp||fs.resp||fs.sv||fs.cls||Object.keys(fs.colf||{}).length||fs.ord);
const FIS_LIM_RENDER = 1500;

/* ---------- situação de uma célula: ok / pendente / atrasado (ocorrência) / não se aplica ---------- */
function fisClasse(v){
  if(!v || v.length > 40) return '';
  const t = norm(v).trim();
  if(!t) return '';
  if(/\b(atrasad|vencid|rescindid|indeferid|irregular|erro|ocorrencia|nao entregue|nao pago|nao paga|nao enviad|nao transmitid|em atraso)/.test(t)) return 'atr';
  if(/\b(pendent|em aberto|aberto|aberta|aguardando|aguarda|falta|andamento|a fazer|a entregar|a pagar|a enviar|a apurar|em analise|parcial|nao iniciad|a vencer)/.test(t)) return 'pend';
  if(/^(ok|sim|x|✓|✔|☑|feito|feita|pago|paga|pagos|pagas)$/.test(t)) return 'ok';
  if(/^(pago |paga |quitad|entregue|transmitid|enviad|conclu|finalizad|em dia|regular$|deferid|sem movimento|s\/ ?movimento|apurad|fechad|declarad|retificad|consolidad|liquidad)/.test(t)) return 'ok';
  if(/^(dispensad|desobrigad|n\/a$|na$|nao se aplica|isent|baixad|cancelad)/.test(t)) return 'na';
  return '';
}
const fisNum = s => { if(s==null || s==='') return NaN; const t = String(s).replace(/R\$|\s|%/g,''); if(!/^-?[\d.]*,?\d+$/.test(t) && !/^-?\d+(\.\d+)?$/.test(t)) return NaN; return /,/.test(t) ? +t.replace(/\./g,'').replace(',','.') : +t; };
const fisData = s => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(s||'').trim()); return m ? m[3]+'-'+m[2]+'-'+m[1] : null; };
const fisCnpj = n => { const d = String(n).padStart(14,'0'); return d.slice(0,2)+'.'+d.slice(2,5)+'.'+d.slice(5,8)+'/'+d.slice(8,12)+'-'+d.slice(12); };

/* Regras de cada controle (do jeito que as planilhas da Inova são preenchidas).
   colunas(nh): índices das colunas de situação; classe(v, linha): ok / pend / atr / na; vazio(linha): texto da célula em branco */
const temDebitoAuto = l => /debito automatic/.test(norm(l.join(' ')));
const FIS_PERFIL = {
  parcelamento: {
    rot: { ok:'Enviados', pend:'A enviar', atr:'Ocorrências', na:'Débito automático' },
    colunas: nh => nh.map((h,i)=>/^(status|situacao)$/.test(h.trim()) ? i : -1).filter(i=>i>=0).slice(0,1),
    classe(v, l){ const t = norm(v).trim();
      if(!t) return temDebitoAuto(l) ? 'na' : 'pend';
      if(/ocorr|erro|atras|vencid|problema|rescindid/.test(t)) return 'atr';
      if(/enviad|pago|quitad|liquidad|entregue/.test(t)) return 'ok';
      if(/encerrad|cancelad|nao e nossa|baixad/.test(t)) return 'na';
      return 'pend'; },
    vazio: () => '', // em branco = a enviar (ou débito automático): a célula fica vazia, como na planilha
  },
  fechamento: {
    rot: { ok:'Enviados / sem movimento', pend:'Em andamento', atr:'Ocorrências', na:'Suspensas e outras' },
    colunas: nh => nh.map((h,i)=>/^(status|situacao)$/.test(h.trim()) ? i : -1).filter(i=>i>=0).slice(0,1),
    classe(v){ const t = norm(v).trim();
      if(!t) return 'pend';
      if(/ocorr|erro|atras/.test(t)) return 'atr';
      if(/enviad|sem movimento|entregue|conclu/.test(t)) return 'ok';
      if(/suspens|proxima|nao e nossa|baixad|inativ|encerrad/.test(t)) return 'na';
      return 'pend'; }, // a apurar, apurado, conferido, verificar a empresa…
    vazio: () => '', // em branco = ainda não apurada (a célula fica vazia, como na planilha)
  },
  // guias de ISS: mesma lógica do fechamento (status em branco = ainda não apurada)
  get iss(){ return { ...FIS_PERFIL.fechamento, rot:{ ok:'Enviadas / sem movimento', pend:'Em andamento', atr:'Ocorrências', na:'Suspensas e outras' } }; },
  obrigacoes: {
    rot: { ok:'Entregues', pend:'Faltam entregar', atr:'Com problema', na:'Não se aplica' },
    // as declarações ficam entre a coluna de tributação e a de observações
    colunas(nh){ const ini = nh.findIndex(h=>/^(tributacao|regime)/.test(h)); if(ini<0) return [];
      let fim = nh.findIndex((h,i)=>i>ini && /^observ/.test(h)); if(fim<0) fim = nh.length;
      return Array.from({length:fim-ini-1}, (_,k)=>ini+1+k); },
    classe(v){ const t = norm(v).trim();
      if(!t) return 'pend';
      if(fisData(v)) return 'ok';
      if(/dispens|desobrig|sem i\.? ?e|i\.? ?e\.? baixad|baixad|matriz|simples|^n\/?a$|nao se aplica|isent|inativ|sem movimento/.test(t)) return 'na';
      if(/entregue|transmitid|enviad|^ok$/.test(t)) return 'ok';
      if(/erro|rejeit|ocorr|atras|multa/.test(t)) return 'atr';
      return 'pend'; },
    vazio: () => 'Falta',
  },
};
const FIS_ROT_PADRAO = { ok:'Em dia / concluídos', pend:'Pendentes', atr:'Atrasados / ocorrências', na:'Não se aplica' };
// opções que aparecem ao clicar numa célula de situação (além das que já estão em uso na planilha)
const FIS_OPCOES = {
  parcelamento: ['Enviado','Salvo','Emitido','Ocorrência','Encerrado'],
  fechamento:   ['Apurado','Conferido','Enviado','Sem Movimento','Ocorrência','Apuração Suspensa','Próxima Apuração','Não é nossa'],
  iss:          ['Apurado','Conferido','Enviado','Sem Movimento','Ocorrência','Apuração Suspensa','Próxima Apuração','Não é nossa'],
  obrigacoes:   ['Dispensada','Sem I.E','Matriz','Simples','Ocorrência'],
};
// nomes que aparecem para escolher nas colunas Responsável e Conferência (além dos que já estão na planilha)
const FIS_PESSOAS = ['Michele','Luma','Douglas','Gabriel'];
const fisColPessoa = h => /^(respons|confer)/.test(norm(h).trim());
// colunas de uma planilha começada do zero no site
const FIS_COLS_NOVO = {
  parcelamento: ['Empresa','CNPJ','Responsável','Órgão','Modalidade','Parcela','Valor','Vencimento','Status','Observações'],
  fechamento:   ['Empresa','CNPJ','Responsável','Conferência','Tributação','Status','Observações'],
  iss:          ['Empresa','CNPJ','Responsável','Conferência','Tributação','Status','Observações'],
  obrigacoes:   ['Empresa','CNPJ','Responsável','Tributação','DCTFWeb','EFD-Reinf','EFD Contribuições','SPED Fiscal','DeSTDA','Observações'],
};

/* ---------- mês de cada aba ("112026", "09.2025", "NOVEMBRO 2026") ---------- */
const FIS_MESES = ['janeiro','fevereiro','marco','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
function fisMesDaAba(nome){
  const t = norm(nome).trim();
  const i = FIS_MESES.findIndex(m=>t.includes(m)), y = /(20\d{2})/.exec(t);
  if(i>=0 && y) return y[1]+'-'+String(i+1).padStart(2,'0');
  const m = /(?:^|\D)(\d{1,2})[.\-\/ ]?(20\d{2})(?:\D|$)/.exec(t);
  if(m && +m[1]>=1 && +m[1]<=12) return m[2]+'-'+String(+m[1]).padStart(2,'0');
  return null;
}
// aba que abre primeiro: a do mês mais recente até hoje (as de meses futuros ficam para depois)
function fisAbaPadrao(abas){
  const hoje = hojeISO().slice(0,7); let best = -1, bm = '';
  abas.forEach((a,i)=>{ const m = fisMesDaAba(a.nome); if(m && m<=hoje && m>=bm){ bm=m; best=i; } });
  return best>=0 ? best : abas.length-1;
}

/* ---------- leitura da planilha (no navegador) ---------- */
function fisCelula(c){
  if(!c || c.v==null) return '';
  if(c.t==='s' || c.t==='str') return String(c.v).replace(/\s+/g,' ').trim();
  if(c.t==='b') return c.v ? 'Sim' : 'Não';
  if(c.t==='e') return '';
  if(c.t==='d' && c.v instanceof Date){ const d=c.v; return String(d.getDate()).padStart(2,'0')+'/'+String(d.getMonth()+1).padStart(2,'0')+'/'+d.getFullYear(); }
  if(c.t==='n'){
    const v = c.v, z = String(c.z||'');
    if(z && z!=='General' && XLSX.SSF.is_date(z)){
      const p = XLSX.SSF.parse_date_code(v);
      if(p && p.y > 1900) return String(p.d).padStart(2,'0')+'/'+String(p.m).padStart(2,'0')+'/'+p.y;
      return c.w ? String(c.w) : '';
    }
    if(Number.isInteger(v) && v>=1e11 && v<1e14) return fisCnpj(v); // CNPJ guardado como número
    if(/"/.test(z) && !/R\$/.test(z)){ try{ return XLSX.SSF.format(z, v); }catch(e){} } // formatos como 00"/"00"/"0000
    if(/%/.test(z)) return (v*100).toLocaleString('pt-BR',{maximumFractionDigits:2})+'%';
    if(/R\$|0[.,]00|#,##0/.test(z)){ const dec = /0[.,]0/.test(z) ? 2 : 0; return (/R\$/.test(z)?'R$ ':'')+v.toLocaleString('pt-BR',{minimumFractionDigits:dec,maximumFractionDigits:dec}); }
    // com formato próprio (ex.: "0"), mostra o que o Excel mostra: 149,43 formatado como inteiro aparece 149
    if(z && z!=='General' && c.w!=null && String(c.w).trim()) return String(c.w).trim().replace(/[.,]/g, ch=>ch===','?'.':',');
    return Number.isInteger(v) ? String(v) : v.toLocaleString('pt-BR',{maximumFractionDigits:2});
  }
  return c.w ? String(c.w).trim() : String(c.v).trim();
}
function fisLerAba(ws, nome){
  if(!ws || !ws['!ref']) return null;
  const rg = XLSX.utils.decode_range(ws['!ref']);
  const R1 = Math.min(rg.e.r, rg.s.r + 7999), C1 = Math.min(rg.e.c, rg.s.c + 119);
  const g = [];
  for(let R=rg.s.r; R<=R1; R++){ const lin=[]; for(let C=rg.s.c; C<=C1; C++) lin.push(fisCelula(ws[XLSX.utils.encode_cell({r:R,c:C})])); g.push(lin); }
  // células mescladas: o valor vale para a área toda (nome da empresa em várias linhas, mês em várias colunas)
  for(const m of ws['!merges']||[]){
    const r0=m.s.r-rg.s.r, c0=m.s.c-rg.s.c; if(r0<0||c0<0||r0>=g.length) continue;
    const v=g[r0][c0]; if(!v) continue;
    for(let r=r0; r<=Math.min(m.e.r-rg.s.r, g.length-1); r++) for(let c=c0; c<=Math.min(m.e.c-rg.s.c, g[0].length-1); c++) if(!g[r][c]) g[r][c]=v;
  }
  // linha de cabeçalho: pontua textos curtos que não são números, datas nem situações; nomes típicos de coluna valem mais
  const ehTexto = v => v && v.length<=60 && isNaN(fisNum(v)) && !fisData(v) && !fisClasse(v);
  const CAB_TIPICO = /^(empresa|cliente|cnpj|cpf|razao|nome|status|situacao|valor|data|venc|prazo|competencia|mes|obs|respons|regime|tributacao|orgao|modalidade|parcela|n[ºo°]|numero|codigo|tipo|declaracao|obrigacao|periodo|municipio|sistema)/;
  let hr=-1, best=1;
  for(let r=0; r<Math.min(25, g.length); r++){
    const txt=[...new Set(g[r].filter(ehTexto))], n = txt.length + txt.filter(v=>CAB_TIPICO.test(norm(v))).length;
    if(n>best){ best=n; hr=r; }
  }
  let cab = hr>=0 ? g[hr].slice() : g[0].map((_,i)=>XLSX.utils.encode_col(rg.s.c+i)), dois = false;
  // cabeçalho em duas linhas (ex.: mês na de cima, item na de baixo)
  if(hr>0){
    const cima = g[hr-1], dist = new Set(cima.filter(Boolean));
    if(dist.size>=2 && cima.filter(Boolean).length < g[hr].filter(Boolean).length && (dois = true)) cab = cab.map((v,i)=> cima[i] && cima[i]!==v ? (v ? cima[i]+' · '+v : cima[i]) : v);
  }
  const titulo = g.slice(0, Math.max(0, hr - (dois ? 1 : 0))).map(l=>[...new Set(l.filter(Boolean))].join(' · ')).filter(Boolean).slice(0,3);
  // a tabela termina na primeira sequência de 3 linhas vazias (abaixo costuma haver listas auxiliares)
  let linhas = [], vazias = 0;
  for(const l of g.slice(hr+1)){
    if(!l.some(Boolean)){ if(++vazias>=3 && linhas.length) break; continue; }
    vazias = 0; linhas.push(l);
  }
  // e na primeira sequência de 2 colunas vazias (à direita costuma haver listas de opções)
  const temDado = i => !!cab[i] || linhas.some(l=>l[i]);
  let fimC = cab.length, vc = 0, comecou = false;
  for(let i=0; i<cab.length; i++){ if(temDado(i)){ comecou = true; vc = 0; } else if(comecou && ++vc>=2){ fimC = i-1; break; } }
  const usa = cab.map((_,i)=> i<fimC && temDado(i));
  cab = cab.map((h,i)=>{ if(h) return h; const vs=linhas.map(l=>l[i]).filter(Boolean); return vs.length && vs.every(v=>/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/.test(v)) ? 'CNPJ' : ''; });
  // coluna sem título logo depois de uma com título (ex.: várias colunas de Observações): "Observações 2"
  let ant = '', seq = 1;
  cab = cab.map((h,i)=>{ if(!usa[i]) return h; if(h){ ant = h; seq = 1; return h; } return ant ? ant+' '+(++seq) : ''; });
  cab = cab.filter((_,i)=>usa[i]).map((h,i)=>h || 'Coluna '+(i+1));
  linhas = linhas.map(l=>l.filter((_,i)=>usa[i])).filter(l=>l.join('|')!==cab.join('|'));
  if(!linhas.length || !cab.length) return null;
  return { nome: nome.trim(), titulo, cab, linhas: linhas.slice(0, 6000) };
}
function fisLerPlanilha(wb){
  const info = (wb.Workbook && wb.Workbook.Sheets) || [];
  const abas = [];
  wb.SheetNames.forEach((n,i)=>{
    if(info[i] && info[i].Hidden) return;      // abas ocultas ficam de fora
    if(/^resumo/i.test(n.trim())) return;      // tabelas dinâmicas de resumo: o painel faz o próprio resumo
    const a = fisLerAba(wb.Sheets[n], n); if(a) abas.push(a); });
  if(!abas.length) throw new Error('Não encontrei nenhuma aba com dados nessa planilha.');
  return { abas: abas.slice(-40) };
}

/* ---------- análise de uma aba ---------- */
let fisAnalises = new WeakMap();
function fisAnalisar(a, tipo){
  if(fisAnalises.has(a)) return fisAnalises.get(a);
  const n = a.cab.length, nh = a.cab.map(h=>norm(h).trim());
  let P = FIS_PERFIL[tipo], status = P ? P.colunas(nh) : [];
  if(!status.length) P = null; // planilha num formato diferente: usa as regras gerais
  const money = [];
  let emp = nh.findIndex(h=>/^(empresa|cliente|razao|contribuinte|nome|fantasia)/.test(h));
  const resp = nh.findIndex(h=>/^respons/.test(h));
  for(let i=0; i<n; i++){
    const vals = a.linhas.map(l=>l[i]).filter(Boolean);
    if(!P){ const comCls = vals.filter(v=>fisClasse(v)).length;
      if((/status|situa|entreg|pago|andamento|feito|conclu|transmi|enviad/.test(nh[i]) && comCls) || (vals.length>=2 && comCls/vals.length>=.5)) status.push(i); }
    if(/valor|saldo|total|montante|divida|principal|multa|juros/.test(nh[i]) && !/qtd|quant|n[ºo°]|numero|data/.test(nh[i])){
      const nums = vals.map(fisNum).filter(x=>!isNaN(x));
      if(nums.length && nums.length>=vals.length*.6 && vals.some(v=>/,\d{2}$|R\$/.test(v))) money.push(i);
    }
  }
  if(emp<0){ for(let i=0; i<n && emp<0; i++){ const vs=a.linhas.map(l=>l[i]).filter(v=>v && isNaN(fisNum(v)) && !fisData(v) && !fisClasse(v)); if(vs.length>=a.linhas.length*.5 && new Set(vs).size>1) emp=i; } }
  status = status.filter(i=>i!==emp);
  const classe = P ? (v,l)=>P.classe(v||'', l) : v=>fisClasse(v);
  const rank = { '':0, na:1, ok:2, pend:3, atr:4 };
  const matriz = status.length >= 3, cont = { ok:0, pend:0, atr:0, na:0 }, tem = [], cel = [], valida = [];
  const cls = a.linhas.map(l=>{
    const ok = emp<0 || !!l[emp]; valida.push(ok);
    const cs = ok ? status.map(i=>classe(l[i], l)) : status.map(()=>''); cel.push(cs);
    const t = new Set(cs.filter(Boolean)); tem.push(t);
    let c = ''; for(const k of cs) if(rank[k]>rank[c]) c=k;
    if(matriz) cs.forEach(k=>{ if(k) cont[k]++; }); else if(c) cont[c]++;
    return c;
  });
  // valores de situação que aparecem (para o filtro "Status")
  const valores = new Map();
  if(status.length===1) a.linhas.forEach((l,r)=>{ if(!valida[r]) return; const v = l[status[0]] || '(em branco)'; valores.set(v, (valores.get(v)||0)+1); });
  const r = { status, emp, resp, money: money.slice(0,3), cls, cel, tem, cont, matriz, valida, valores, P,
              rot: P ? P.rot : FIS_ROT_PADRAO, vazio: P ? P.vazio : ()=>'' };
  fisAnalises.set(a, r);
  return r;
}
function fisResumo(dados, tipo){
  const i = fisAbaPadrao(dados.abas), a = dados.abas[i], x = fisAnalisar(a, tipo);
  return { abas: dados.abas.length, aba: a.nome, linhas: x.valida.filter(Boolean).length, ok:x.cont.ok, pend:x.cont.pend, atr:x.cont.atr, na:x.cont.na };
}

/* ---------- navegação ---------- */
async function abrirFiscal(tipo){
  if(!fs.senhas) fisCarregarSenhas();
  if(tipo && !FIS_TIPOS[tipo]) tipo='';
  fs.tipo = tipo; fisLimparFiltros();
  if(tipo && fs.filtroIni){ Object.assign(fs, fs.filtroIni); fs.filtroIni = null; } // veio de um clique na visão geral
  [...$('fisTabs').children].forEach(b=>b.classList.toggle('on', b.dataset.t===tipo));
  document.querySelectorAll('#sbFis [data-fis]').forEach(a=>a.classList.toggle('on', a.dataset.fis===tipo));
  $('fisTit').textContent = tipo ? FIS_TIPOS[tipo].nome : 'Fiscal';
  $('fisSub').textContent = tipo ? FIS_TIPOS[tipo].desc : 'Parcelamentos, fechamento fiscal e obrigações acessórias em um lugar só.';
  document.title = (tipo ? FIS_TIPOS[tipo].nome : 'Fiscal')+' · Painel do consultor';
  $('fisHome').hidden = !!tipo; $('fisTipo').hidden = !tipo;
  fisAbasLateral();
  if(!tipo){ $('fisHome').innerHTML = fs.resumos ? '' : '<div class="nodata">Carregando…</div>'; if(fs.resumos) fisDesenharHome();
    await fisCarregarResumos(); fisDesenharHome(); await fisCarregarHome(); return fisDesenharHome(); }
  fisCarregarResumos();
  if(!fs.dados[tipo]){ $('fisHist').innerHTML='<li class="none">Carregando…</li>'; $('fisView').innerHTML='<div class="nodata">Carregando planilha…</div>'; }
  else fisDesenharTipo();
  await fisCarregarTipo(tipo);
  if(tipo==='iss' && fs.tipo==='iss') fisAlertaVenc(); // toda vez que entra nas guias de ISS
}
async function fisCarregarResumos(){
  try{ fs.resumos = await api('fiscal'); }catch(e){ return falha(e); }
  for(const t in FIS_TIPOS){ const r = fs.resumos[t] && fs.resumos[t].resumo, el=$('sbFisN-'+t), n = r ? (r.pend||0)+(r.atr||0) : 0;
    if(el){ el.textContent = n || ''; el.className = r && r.atr ? 'alerta' : ''; el.title = n ? `${r.pend||0} pendente(s) e ${r.atr||0} ocorrência(s) em ${r.aba||'a aba atual'}` : ''; } }
}
async function fisCarregarTipo(tipo, paraHome){
  try{
    const d = await api('fiscal?tipo='+tipo); if(fs.tipo!==tipo && !paraHome) return;
    fs.dados[tipo] = { historico: d.historico, versoes: new Map(d.atual ? [[d.atual.id, d.atual]] : []) };
    if(!fs.verId[tipo] || !d.historico.some(h=>h.id===fs.verId[tipo])) fs.verId[tipo] = d.atual ? d.atual.id : null;
    await fisGarantirVersao(tipo);
  }catch(e){ if(!e.silent){ falha(e); $('fisView').innerHTML='<div class="nodata">Não consegui carregar. Recarregue a página.</div>'; } return; }
  if(fs.tipo===tipo) fisDesenharTipo();
}
async function fisGarantirVersao(tipo){
  const D = fs.dados[tipo], id = fs.verId[tipo];
  if(id && !D.versoes.has(id)) D.versoes.set(id, await api('fiscal?id='+id));
}
const fisVersao = () => { const D=fs.dados[fs.tipo]; return D && fs.verId[fs.tipo] ? D.versoes.get(fs.verId[fs.tipo]) : null; };

/* ---------- tela inicial do fiscal ---------- */
/* ---------- visão geral: um painel (dash) por controle, com o mês mais recente de cada planilha ---------- */
const FIS_DASH = {
  parcelamento: { un:'parcelamentos', rot:{ ok:'Enviados', pend:'Faltam enviar', atr:'Ocorrências', na:'Débito automático' },
    sub:{ ok:'parcelamentos já enviados', pend:'salvos, emitidos ou em branco', atr:'marcados como ocorrência', na:'pagam sozinhos, não precisa enviar' }, branco:'Em branco (a enviar)' },
  fechamento:   { un:'empresas', rot:{ ok:'Fechadas', pend:'Faltam fechar', atr:'Ocorrências', na:'Suspensas e outras' },
    sub:{ ok:'enviado ou sem movimento', pend:'em branco, apurado ou conferido', atr:'marcadas como ocorrência', na:'suspensa, próxima apuração, não é nossa' }, branco:'Em branco (não apurada)' },
  iss:          { un:'empresas', rot:{ ok:'Guias enviadas', pend:'Faltam enviar', atr:'Ocorrências', na:'Suspensas e outras' },
    sub:{ ok:'enviada ou sem movimento', pend:'em branco, apurada ou conferida', atr:'marcadas como ocorrência', na:'suspensa, próxima apuração, não é nossa' }, branco:'Em branco (não apurada)' },
  obrigacoes:   { un:'empresas', rot:{ ok:'Tudo entregue', pend:'Com obrigação pendente', atr:'Com problema', na:'Nada a entregar' },
    sub:{ ok:'empresas com todas as obrigações entregues', pend:'falta entregar pelo menos uma', atr:'alguma obrigação com erro ou multa', na:'tudo dispensado ou não se aplica' } },
};
const fisPct = (n, t) => t ? Math.round(100*n/t) : 0;
const fisN = n => (n||0).toLocaleString('pt-BR');
// barra empilhada ok / pendente / problema / à parte, com a explicação no passar do mouse
function fisBarraDash(c, rot, alta){
  const t = (c.ok||0)+(c.pend||0)+(c.atr||0)+(c.na||0); if(!t) return '<div class="fdbar vazia"></div>';
  return `<div class="fdbar${alta?' alta':''}">${['ok','pend','atr','na'].map(k=>c[k] ? `<i class="${k}" style="flex:${c[k]}" title="${esc(rot[k])}: ${fisN(c[k])} (${fisPct(c[k],t)}%)"></i>` : '').join('')}</div>`;
}
async function fisCarregarHome(){
  await Promise.all(Object.keys(FIS_TIPOS).map(t => fs.resumos && fs.resumos[t] && (!fs.dados[t] || !fs.dados[t].versoes.has(fs.resumos[t].id)) ? fisCarregarTipo(t, true) : null));
}
function fisDash(t){
  const T = FIS_TIPOS[t], x = fs.resumos[t], D = fs.dados[t], M = FIS_DASH[t];
  const cab = (meta) => `<div class="fdh"><div class="av" style="--c:${T.cor}">${ICON[T.ic]}</div><div class="fdt"><h2>${esc(T.nome)}</h2><div class="meta">${meta}</div></div><a class="btn sm" href="#fiscal/${t}">Abrir →</a></div>`;
  if(!x) return `<section class="fdash" style="--c:${T.cor}">${cab(esc(T.desc))}<div class="nodata">Nenhuma planilha ainda. <a href="#fiscal/${t}">Começar →</a></div></section>`;
  const v = D && D.historico[0] && D.versoes.get(D.historico[0].id);
  if(!v) return `<section class="fdash" style="--c:${T.cor}">${cab('Carregando…')}<div class="nodata">Carregando…</div></section>`;
  const a = v.dados.abas[fisAbaPadrao(v.dados.abas)], X = fisAnalisar(a, t), R = M.rot;
  const rows = a.linhas.map((_,i)=>i).filter(i=>X.valida[i]), total = rows.length;
  const c = { ok:0, pend:0, atr:0, na:0 }; rows.forEach(i=>{ if(X.cls[i]) c[X.cls[i]]++; });
  const conta = c.ok+c.pend+c.atr; // o que entra na conta do "concluído" (sem os que ficam à parte)
  const nome = i => X.emp>=0 ? a.linhas[i][X.emp] : a.linhas[i].find(Boolean);
  const resp = i => X.resp>=0 ? (a.linhas[i][X.resp]||'') : '';
  const meta = `Aba <b>${esc(a.nome)}</b> · atualizado em ${esc(dataBR(v.editadoEm || v.enviadoEm))}`;
  const tile = (k, n, extra) => `<button type="button" class="fdk ${k}" data-ir="${t}" data-cls="${k}" title="Abrir ${esc(T.nome)} só com ${esc(R[k].toLowerCase())}"><span>${esc(R[k])}</span><b>${fisN(n)}${extra||''}</b><small>${esc(M.sub[k])}</small></button>`;
  // obrigações: contagem por declaração (célula a célula)
  let cel = null;
  if(X.matriz){ cel = { ok:0, pend:0, atr:0, na:0 }; rows.forEach(i=>X.cel[i].forEach(k=>{ if(k) cel[k]++; })); }
  const empresasDistintas = t==='parcelamento' && X.emp>=0 ? new Set(rows.map(i=>norm(a.linhas[i][X.emp]).trim())).size : 0;
  const tiles = `<div class="fdks">
    <div class="fdk tot"><span>${t==='parcelamento' ? 'Parcelamentos' : 'Empresas'}</span><b>${fisN(total)}</b><small>${empresasDistintas ? `de ${fisN(empresasDistintas)} empresa(s)` : 'no mês'}</small></div>
    ${tile('ok', c.ok, conta ? ` <em>${fisPct(c.ok, conta)}%</em>` : '')}${tile('pend', c.pend)}${tile('atr', c.atr)}${c.na ? tile('na', c.na) : ''}
    ${cel ? `<div class="fdk tot"><span>Declarações entregues</span><b>${fisN(cel.ok)} <em>de ${fisN(cel.ok+cel.pend+cel.atr)}</em></b><small>${fisPct(cel.ok, cel.ok+cel.pend+cel.atr)}% · faltam ${fisN(cel.pend+cel.atr)}</small></div>` : ''}
  </div>`;
  const prog = `<div class="fdprog"><div class="fdprogt"><b>${fisPct(c.ok, conta)}% concluído</b><span>${fisN(c.ok)} de ${fisN(conta)} ${M.un}${c.na ? ` · ${fisN(c.na)} à parte` : ''}</span></div>${fisBarraDash(c, R, true)}
    <div class="fdleg">${['ok','pend','atr','na'].filter(k=>c[k]).map(k=>`<span><i class="${k}"></i>${esc(R[k])} ${fisN(c[k])}</span>`).join('')}</div></div>`;
  // painel 1: por status (ou por obrigação)
  let p1 = '';
  if(X.matriz){
    const linhas = X.status.map((col,j)=>{ const k = { ok:0, pend:0, atr:0, na:0 }; rows.forEach(i=>{ const s = X.cel[i][j]; if(s) k[s]++; });
      return { nome:a.cab[col], k, n:k.ok+k.pend+k.atr }; }).filter(o=>o.n || o.k.na);
    p1 = `<div class="fdp"><h3>Por obrigação</h3><div class="fdlist">${linhas.map(o=>`<div class="fdrow" title="${esc(o.nome)}: ${fisN(o.k.ok)} entregue(s), ${fisN(o.k.pend)} falta(m), ${fisN(o.k.atr)} com problema, ${fisN(o.k.na)} não se aplica">
        <span class="fdn">${esc(o.nome)}</span>${fisBarraDash(o.k, { ok:'Entregues', pend:'Faltam', atr:'Com problema', na:'Não se aplica' })}<span class="fdv">${o.n ? `<b>${fisN(o.k.ok)}</b> de ${fisN(o.n)}${o.k.pend+o.k.atr ? ` · <em>faltam ${fisN(o.k.pend+o.k.atr)}</em>` : ''}` : 'não se aplica'}</span></div>`).join('')}</div></div>`;
  } else if(X.status.length===1){
    const col = X.status[0], cont = new Map();
    rows.forEach(i=>{ const v = a.linhas[i][col]||''; const g = cont.get(v) || { n:0, k:X.cls[i] }; g.n++; cont.set(v, g); });
    const vs = [...cont.entries()].sort((p,q)=>q[1].n-p[1].n), max = Math.max(...vs.map(e=>e[1].n));
    p1 = `<div class="fdp"><h3>Por status</h3><div class="fdlist">${vs.map(([v,g])=>`<button type="button" class="fdrow" data-ir="${t}" data-sv="${esc(v||'(em branco)')}" title="Abrir só com ${esc(v||'status em branco')}">
        <span class="fdn"><span class="fisst ${g.k}${v?'':' vazio'}">${esc(v || M.branco || 'Em branco')}</span></span><div class="fdbar"><i class="${g.k}" style="flex:0 0 ${(100*g.n/max).toFixed(1)}%"></i></div><span class="fdv"><b>${fisN(g.n)}</b> · ${fisPct(g.n, total)}%</span></button>`).join('')}</div></div>`;
  }
  // painel 2: por responsável
  let p2 = '';
  if(X.resp>=0){
    const pes = new Map();
    rows.forEach(i=>{ const r = resp(i), g = pes.get(r) || { ok:0, pend:0, atr:0, na:0 };
      if(X.matriz) X.cel[i].forEach(k=>{ if(k) g[k]++; }); else if(X.cls[i]) g[X.cls[i]]++;
      pes.set(r, g); });
    const ps = [...pes.entries()].sort((p,q)=>(q[1].ok+q[1].pend+q[1].atr)-(p[1].ok+p[1].pend+p[1].atr) || p[0].localeCompare(q[0],'pt-BR'));
    p2 = `<div class="fdp"><h3>Por responsável${X.matriz ? ' <small>(declarações)</small>' : ''}</h3><div class="fdlist">${ps.map(([r,g])=>{ const n = g.ok+g.pend+g.atr;
        return `<button type="button" class="fdrow" ${r ? `data-ir="${t}" data-resp="${esc(r)}"` : ''} title="${esc(r||'Sem responsável')}: ${fisN(g.ok)} concluído(s) de ${fisN(n)}">
        <span class="fdn">${r ? `<span class="fisst pes">${esc(r)}</span>` : '<i>Sem responsável</i>'}</span>${fisBarraDash(g, R)}<span class="fdv"><b>${fisN(g.ok)}</b> de ${fisN(n)}${g.pend+g.atr ? ` · <em>faltam ${fisN(g.pend+g.atr)}</em>` : ''}</span></button>`; }).join('')}</div></div>`;
  }
  // painel 3: o que falta
  const falta = rows.filter(i=>X.cls[i]==='atr').concat(rows.filter(i=>X.cls[i]==='pend'));
  const oque = i => X.matriz ? X.status.filter((_,j)=>X.cel[i][j]==='pend' || X.cel[i][j]==='atr').map(col=>a.cab[col]) : [];
  const p3 = `<div class="fdp"><h3>${esc(R.pend)}${c.atr ? ' e ocorrências' : ''} <small>${fisN(falta.length)}</small></h3>${falta.length ? `<ul class="fdfalta">${falta.slice(0,10).map(i=>{ const o = oque(i), st = X.status.length===1 ? a.linhas[i][X.status[0]] : '';
      return `<li class="${X.cls[i]}"><b>${esc(nome(i)||'')}</b>${resp(i) ? `<span class="fisst pes">${esc(resp(i))}</span>` : ''}${st ? `<span class="fisst ${X.cls[i]}">${esc(st)}</span>` : ''}${o.length ? `<small>${esc(o.slice(0,4).join(', '))}${o.length>4 ? ` +${o.length-4}` : ''}</small>` : ''}</li>`; }).join('')}</ul>
      ${falta.length>10 ? `<button type="button" class="btn sm" data-ir="${t}" data-cls="pend">Ver todas as ${fisN(falta.length)} →</button>` : ''}` : '<div class="fdok">Tudo em dia neste mês 🎉</div>'}</div>`;
  return `<section class="fdash" style="--c:${T.cor}">${cab(meta)}${t==='iss' ? fisPainelVenc(a, X, true) : ''}${tiles}${prog}<div class="fdgrid">${p1}${p2}${p3}</div></section>`;
}
function fisDesenharHome(){
  if(!fs.resumos || fs.tipo) return;
  $('fisHome').innerHTML = Object.keys(FIS_TIPOS).map(fisDash).join('');
}
// clicar num número, status ou responsável abre o controle já filtrado
$('fisHome').addEventListener('click', e=>{
  const b = e.target.closest('[data-ir]'); if(!b) return;
  fs.filtroIni = { cls:b.dataset.cls||'', sv:b.dataset.sv||'', resp:b.dataset.resp||'' };
  location.hash = 'fiscal/'+b.dataset.ir;
});

/* ---------- tela de um controle ---------- */
function fisAbaAtual(v){
  const abas = v.dados.abas;
  let ai = abas.findIndex(a=>a.nome===fs.aba[fs.tipo]); if(ai<0) ai = fisAbaPadrao(abas);
  fs.aba[fs.tipo] = abas[ai].nome; return ai;
}
// só a versão mais recente pode ser editada (as antigas ficam como estavam, para consulta)
function fisPodeEditar(){ const D=fs.dados[fs.tipo], v=fisVersao(); return !!(D && v && D.historico[0] && v.id===D.historico[0].id); }
function fisDesenharTipo(){
  const D = fs.dados[fs.tipo]; if(!D) return;
  fisFecharEditor(false);
  fisFecharFiltro();
  const ul = $('fisHist'); ul.innerHTML = '';
  if(!D.historico.length) ul.innerHTML = '<li class="none">Nenhuma versão ainda. A primeira aparece aqui.</li>';
  D.historico.forEach((h,i)=>{
    const li=document.createElement('li'); li.className = h.id===fs.verId[fs.tipo] ? 'on' : '';
    const r = h.resumo||{};
    li.innerHTML = `<div class="n"><b></b><small>${esc(dataBR(h.enviadoEm))} · ${r.abas||0} aba(s)${h.editadoEm?' · editada '+esc(dataBR(h.editadoEm)):''}</small></div>${i===0?'<span class="tag">atual</span>':''}<button class="x" title="Apagar versão">×</button>`;
    li.querySelector('b').textContent = h.arquivo || 'planilha';
    li.onclick = async ev => { if(ev.target.closest('.x')) return; fs.verId[fs.tipo]=h.id; fs.aba[fs.tipo]=null;
      try{ await fisGarantirVersao(fs.tipo); }catch(e){ return falha(e); } fisDesenharTipo(); };
    li.querySelector('.x').onclick = () => fisApagar(h);
    ul.append(li);
  });
  const v = fisVersao();
  if(!v){ fisAbasLateral(); $('fisView').innerHTML = `<div class="empty"><b>Nenhuma planilha de ${esc(FIS_TIPOS[fs.tipo].nome.toLowerCase())} ainda</b>${fs.tipo==='iss' ? 'Monte a planilha com as empresas que têm ISS, pegando as colunas e os dados do Fechamento fiscal. Depois é só ir criando os meses com “+ Novo mês”.' : 'Comece a planilha aqui no site e vá criando os meses com “+ Novo mês”.'}<div style="margin-top:14px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap">${fs.tipo==='iss' ? '<button type="button" class="btn primary" data-dofech>Montar a partir do Fechamento</button>' : ''}<button type="button" class="btn" data-zero>Começar sem planilha</button></div></div>`; return; }
  const abas = v.dados.abas, ai = fisAbaAtual(v);
  fisAbasLateral();
  const a = abas[ai], X = fisAnalisar(a, fs.tipo), R = X.rot, ed = fisPodeEditar();
  const antiga = D.historico[0] && v.id!==D.historico[0].id;
  const sv = X.status.length===1 ? X.status[0] : -1;
  // filtros
  const q = norm(fs.q), filtradas = [];
  a.linhas.forEach((l,i)=>{
    if(!X.valida[i]) return;
    if(fs.emp && X.emp>=0 && l[X.emp]!==fs.emp) return;
    if(fs.resp && X.resp>=0 && l[X.resp]!==fs.resp) return;
    if(fs.sv && sv>=0 && (l[sv]||'(em branco)')!==fs.sv) return;
    if(fs.cls && (X.matriz ? !X.tem[i].has(fs.cls) : X.cls[i]!==fs.cls)) return;
    if(q && !norm(l.join(' ')).includes(q)) return;
    for(const c in fs.colf) if(!fs.colf[c].has(l[c]||'')) return; // filtro da setinha de cada coluna (como no Excel)
    filtradas.push(i);
  });
  if(fs.ord && fs.ord.c < a.cab.length){ const { c, dir } = fs.ord; filtradas.sort((x,y)=>dir*fisComparar(a.linhas[x][c], a.linhas[y][c]) || x-y); }
  const cnt = { ok:0, pend:0, atr:0, na:0 };
  filtradas.forEach(i=>{ if(X.matriz) X.cel[i].forEach(k=>{ if(k) cnt[k]++; }); else if(X.cls[i]) cnt[X.cls[i]]++; });
  const lista = col => col>=0 ? [...new Set(a.linhas.map(l=>l[col]).filter(Boolean))].sort((x,y)=>x.localeCompare(y,'pt-BR')) : [];
  const empresas = lista(X.emp), resps = lista(X.resp);
  const somas = X.money.map(i=>[a.cab[i], filtradas.reduce((t,r)=>{ const n=fisNum(a.linhas[r][i]); return t+(isNaN(n)?0:n); },0)]);
  const k = (l,v,c,cls) => `<button type="button" class="fiskpi${cls && fs.cls===cls?' on':''}" ${cls?`data-cls="${cls}"`:''} style="--c:${c}"><span>${l}</span><b>${v}</b></button>`;
  const temStatus = X.status.length>0, nEmp = X.valida.filter(Boolean).length;
  const sel = (id, rot, vals, atual, cont) => vals.length>1 ? `<select id="${id}" title="${esc(rot)}"><option value="">${esc(rot)}: todos</option>${vals.map(e=>`<option value="${esc(e)}"${e===atual?' selected':''}>${esc(e)}${cont?` (${cont.get(e)})`:''}</option>`).join('')}</select>` : '';
  const svVals = sv>=0 ? [...X.valores.keys()].sort((x,y)=>X.valores.get(y)-X.valores.get(x)) : [];
  // olhinho das senhas na primeira coluna de cada empresa
  const celula = (l, r, i) => { const h = celula0(l, r, i); if(i!==0 || !X.valida[r]) return h;
    const tem = fs.senhas && fs.senhas.has(fisChaveEmp(a, X, l));
    return h.replace(/^(<td[^>]*>)/, `$1<button type="button" class="fisolho${tem?' on':''}" title="${tem?'Ver as senhas desta empresa':'Nenhuma senha ainda: clique para adicionar'}">${FIS_OLHO}</button>`); };
  const celula0 = (l, r, i) => {
    const v = l[i]||'', j = X.status.indexOf(i);
    if(j>=0 && X.valida[r]){ const c = X.cel[r][j]; if(c){ const txt = v ? (X.P && fs.tipo==='obrigacoes' && c==='ok' && fisData(v) ? '✓ '+v : v) : X.vazio(l);
        if(txt) return `<td data-c="${i}"><span class="fisst ${c}${v?'':' vazio'}">${esc(txt)}</span></td>`; } }
    if(v && fisColPessoa(a.cab[i])) return `<td data-c="${i}"><span class="fisst pes">${esc(v)}</span></td>`;
    if(fs.tipo==='iss' && i===fisColVenc(a) && fisData(v) && X.valida[r] && X.cls[r]!=='ok' && X.cls[r]!=='na'){
      const dias = Math.round((new Date(fisData(v)+'T12:00') - new Date(hojeISO()+'T12:00'))/864e5);
      if(dias<=3) return `<td data-c="${i}"><span class="fisst ${dias<=0?'atr':'pend'}" title="${dias<0?'Venceu e a guia não foi enviada':'Vence em '+dias+' dia(s)'}">${esc(v)} · ${dias<0?'vencida':dias===0?'vence hoje':'faltam '+dias+'d'}</span></td>`; }
    return `<td data-c="${i}" class="${X.money.includes(i)||(v && !isNaN(fisNum(v)) && v.length<12)?'num':''}${i===X.emp?' emp':''}" title="${v.length>40?esc(v):''}">${esc(v)}</td>`;
  };
  // a tabela é redesenhada a cada alteração: guarda a rolagem para não pular de lugar
  const scAnt = $('fisView').querySelector('.fisscroll'), rol = scAnt ? [scAnt.scrollTop, scAnt.scrollLeft] : null;
  const bt = (attr, txt, tit) => `<button type="button" class="btn sm" ${attr} title="${esc(tit)}">${txt}</button>`;
  $('fisView').innerHTML = `
    ${antiga ? `<div class="fisaviso">Você está vendo uma versão antiga (${esc(dataBR(v.enviadoEm))}), só para consulta. <a href="#" data-atual>Voltar para a atual</a> para editar.</div>` : ''}
    ${abas.length>1 || ed ? `<div class="fisabas" role="tablist">${abas.map((x,i)=>{ const at=fisAnalisar(x, fs.tipo).cont.atr;
        return `<button type="button" data-aba="${i}" class="${i===ai?'on':''}">${esc(x.nome)}${at?`<em>${at}</em>`:''}</button>`; }).join('')}${ed ? '<button type="button" class="fisnova" data-novomes title="Cria a aba do mês seguinte copiando as empresas">+ Novo mês</button>' : ''}</div>` : ''}
    ${fs.tipo==='iss' ? fisPainelVenc(a, X) : ''}
    <div class="fiscard">
      ${a.titulo.length ? `<div class="fistit">${a.titulo.map(t=>`<div>${esc(t)}</div>`).join('')}</div>` : ''}
      <div class="fiskpis">
        ${k('Empresas', fisTemFiltro() ? `${filtradas.length.toLocaleString('pt-BR')} <small>de ${nEmp.toLocaleString('pt-BR')}</small>` : nEmp.toLocaleString('pt-BR'), '#566BAF', '')}
        ${temStatus ? k(esc(R.ok), cnt.ok.toLocaleString('pt-BR'), '#34c759', 'ok') + k(esc(R.pend), cnt.pend.toLocaleString('pt-BR'), '#ff9500', 'pend') + k(esc(R.atr), cnt.atr.toLocaleString('pt-BR'), '#d70015', 'atr') + (cnt.na||fs.cls==='na' ? k(esc(R.na), cnt.na.toLocaleString('pt-BR'), '#8e8e93', 'na') : '') : ''}
        ${somas.map(([n,s])=>k(esc(n), brl(s), '#902884', '')).join('')}
      </div>
      <div class="fisfil">
        <label class="fisbusca"><span>${ICON.search}</span><input id="fisQ" type="search" placeholder="Buscar empresa, CNPJ, observação…" value="${esc(fs.q)}" autocomplete="off"></label>
        ${sel('fisEmp', X.emp>=0 ? a.cab[X.emp] : '', empresas, fs.emp)}
        ${sel('fisResp', X.resp>=0 ? a.cab[X.resp] : '', resps, fs.resp)}
        ${sel('fisSv', sv>=0 ? a.cab[sv] : '', svVals, fs.sv, X.valores)}
        ${fisTemFiltro() ? '<button type="button" class="btn sm" id="fisLimpar">Limpar filtros</button>' : ''}
      </div>
      <div class="fisacoes">
        ${ed ? bt('data-novalin', '+ Empresa', 'Adiciona uma empresa nesta aba') + (fs.tipo==='iss' ? bt('data-dofech', '+ Empresas do Fechamento', 'Escolhe na lista do Fechamento fiscal as empresas que têm ISS e acrescenta nesta aba') + bt('data-venc', 'Vencimentos', 'Dia de vencimento do ISS de cada município; preenche a data de cada empresa') : '') + bt('data-edaba', 'Colunas e aba', 'Renomear ou excluir a aba, criar ou apagar colunas') : ''}
        ${ed ? bt('data-desfazer', '↶ Desfazer', 'Desfaz a última alteração (Ctrl+Z)') + bt('data-refazer', '↷ Refazer', 'Refaz o que foi desfeito (Ctrl+Y)') : ''}
        ${bt('data-log', 'Alterações', 'O que foi mudado aqui no site, por data')}
        ${bt('data-baixar', 'Baixar Excel', 'Baixa todas as abas numa planilha .xlsx')}
        <span class="fisinfo"><span id="fisSalvo">${fisTextoSalvo()}</span>${esc(v.arquivo)} · ${esc(dataBR(v.editadoEm || v.enviadoEm))}</span>
      </div>
      ${filtradas.length ? `<div class="fisscroll"><table class="fistab${ed?' ed':''}"><thead><tr>${a.cab.map((h,i)=>`<th data-c="${i}" class="${X.money.includes(i)?'num':''}${fs.colf[i]||(fs.ord&&fs.ord.c===i)?' filt':''}" title="Filtrar e ordenar"><span class="thw">${esc(h)}<i class="fisseta">${fs.ord&&fs.ord.c===i ? (fs.ord.dir>0?'↑':'↓') : ''}${fs.colf[i]?'⏷':'▾'}</i></span></th>`).join('')}${ed?'<th class="fisdel"></th>':''}</tr></thead><tbody>${
        filtradas.slice(0, FIS_LIM_RENDER).map(r=>{ const l=a.linhas[r];
          return `<tr data-r="${r}" class="${X.cls[r]?'r-'+X.cls[r]:''}${X.valida[r]?'':' extra'}">${a.cab.map((_,i)=>celula(l, r, i)).join('')}${ed?'<td class="fisdel"><button type="button" class="fisx" data-del title="Remover esta empresa da aba">×</button></td>':''}</tr>`; }).join('')
      }</tbody></table></div>${filtradas.length>FIS_LIM_RENDER?`<small class="hint">Mostrando ${FIS_LIM_RENDER} de ${filtradas.length.toLocaleString('pt-BR')} linhas. Use a busca ou os filtros para achar o resto.</small>`:''}`
      : `<div class="nodata">${a.linhas.length ? 'Nenhuma linha com esses filtros.' : 'Esta aba ainda não tem empresas.'+(ed?' Use “+ Empresa” para adicionar.':'')}</div>`}
    </div>`;
  const sc = $('fisView').querySelector('.fisscroll'); if(sc && rol){ sc.scrollTop = rol[0]; sc.scrollLeft = rol[1]; }
  // a barra de meses mostra o mês aberto
  const barra = $('fisView').querySelector('.fisabas'), on = barra && barra.querySelector('.on');
  if(on) barra.scrollLeft = on.offsetLeft - barra.clientWidth/2 + on.offsetWidth/2;
  // a célula selecionada continua marcada depois de redesenhar
  fisPintarSel(); fisFixarCab();
}
function fisAbasLateral(){
  const box = $('sbFisAbas'), v = fs.tipo ? fisVersao() : null;
  $('sbFisAbasT').parentElement.hidden = !v || v.dados.abas.length<2;
  box.innerHTML = '';
  if(!v || v.dados.abas.length<2) return;
  // mais recentes primeiro
  v.dados.abas.map((a,i)=>[a,i]).reverse().forEach(([a,i])=>{ const at = fisAnalisar(a, fs.tipo).cont.atr;
    const b=document.createElement('a'); b.href='#'; b.className='sbi'+(a.nome===fs.aba[fs.tipo]?' on':''); b.dataset.aba=i;
    b.innerHTML = `${ICON.table}<span>${esc(a.nome)}</span>${at?`<em class="alerta">${at}</em>`:''}`; box.append(b); });
}

/* ---------- senhas dos clientes (o .txt de cada empresa), abertas pelo olhinho ---------- */
const FIS_OLHO = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
async function fisCarregarSenhas(){
  try{ fs.senhas = new Set(await api('senhas')); }catch(e){ fs.senhas = fs.senhas || new Set(); return; }
  if(fs.tipo && fs.dados[fs.tipo] && !$('v-fiscal').hidden) fisDesenharTipo();
}
// a empresa é a mesma nos três controles: pelo CNPJ (só números) ou, sem CNPJ, pelo nome
function fisChaveEmp(a, X, l){
  for(const v of l){ const d = String(v||'').trim(); if(/^\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}$/.test(d) || /^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(d)) return 'c:'+d.replace(/\D/g,''); }
  const n = norm(X.emp>=0 ? l[X.emp] : l.find(Boolean)).replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim().slice(0,120);
  return n.length>=2 ? 'n:'+n : '';
}
const fsn = { el:null, chave:'', emp:'', texto:'', arquivo:'', editando:false };
function fisSenhaEl(){
  if(fsn.el) return fsn.el;
  const m = document.createElement('div'); m.className = 'modal'; m.id = 'mSenha'; m.hidden = true;
  m.innerHTML = `<div class="mbox fissenha"><div class="fsh"><div class="fshi">${FIS_OLHO}</div><div style="flex:1;min-width:0"><h2>Senhas</h2><p class="s" id="fsEmp"></p></div><button type="button" class="fsx" data-fs="fechar" title="Fechar (Esc)">×</button></div><div id="fsCorpo"></div>
    <input type="file" id="fsArq" accept=".txt,text/plain" hidden></div>`;
  document.body.append(m); fsn.el = m;
  m.addEventListener('mousedown', e=>{ if(e.target===m) fisFecharSenhas(); });
  m.addEventListener('click', e=>{ const b = e.target.closest('[data-fs]'); if(b) fisSenhaAcao(b.dataset.fs, b); });
  m.querySelector('#fsArq').onchange = e=>{ const f = e.target.files[0]; e.target.value = ''; if(f) fisLerTxt(f); };
  m.addEventListener('dragover', e=>{ e.preventDefault(); m.querySelector('.fissenha').classList.add('over'); });
  m.addEventListener('dragleave', e=>{ if(e.target===m) m.querySelector('.fissenha').classList.remove('over'); });
  m.addEventListener('drop', e=>{ e.preventDefault(); m.querySelector('.fissenha').classList.remove('over'); const f = e.dataTransfer.files[0]; if(f) fisLerTxt(f); });
  document.addEventListener('keydown', e=>{ if(e.key==='Escape' && !m.hidden && $('mConf').hidden){ e.stopPropagation(); fisFecharSenhas(); } }, true);
  return m;
}
async function fisAbrirSenhas(r){
  const a = fisAbaObj(); if(!a || !a.linhas[r]) return;
  const X = fisAnalisar(a, fs.tipo), l = a.linhas[r], chave = fisChaveEmp(a, X, l);
  if(!chave) return toast('Esta linha não tem CNPJ nem nome de empresa.');
  const m = fisSenhaEl();
  Object.assign(fsn, { chave, emp:fisNomeEmp(a, X, r) || l.find(Boolean), texto:'', arquivo:'', editando:false });
  m.querySelector('#fsEmp').textContent = fsn.emp + (chave.startsWith('c:') ? ' · CNPJ '+fisCnpj(chave.slice(2)) : '');
  m.querySelector('#fsCorpo').innerHTML = '<div class="nodata">Carregando…</div>'; m.hidden = false;
  try{ const d = await api('senhas?chave='+encodeURIComponent(chave)); if(fsn.chave!==chave) return;
    fsn.texto = d.texto; fsn.arquivo = d.arquivo; fsn.em = d.atualizadoEm; fsn.editando = !d.texto; }
  catch(e){ falha(e); return fisFecharSenhas(); }
  fisDesenharSenhas();
}
function fisFecharSenhas(){ if(fsn.el){ fsn.el.hidden = true; fsn.el.querySelector('#fsCorpo').innerHTML = ''; } fsn.texto = ''; } // não deixa a senha na tela
function fisDesenharSenhas(){
  const c = fsn.el.querySelector('#fsCorpo');
  if(fsn.editando){
    c.innerHTML = `<p class="fsdica">${fsn.texto ? 'Edite o texto e salve.' : 'Nenhuma senha cadastrada para esta empresa.'} Cole o conteúdo do .txt abaixo, ou arraste o arquivo para esta janela.</p>
      <textarea id="fsTxt" spellcheck="false" placeholder="Cole aqui o conteúdo do .txt do cliente…"></textarea>
      <div class="mact"><button type="button" class="btn left" data-fs="arquivo">Escolher .txt</button>${fsn.texto ? '<button type="button" class="btn" data-fs="cancelar">Cancelar</button>' : ''}<button type="button" class="btn primary" data-fs="salvar">Salvar</button></div>`;
    const t = c.querySelector('#fsTxt'); t.value = fsn.rascunho != null ? fsn.rascunho : fsn.texto; fsn.rascunho = null; setTimeout(()=>t.focus(), 30);
    return;
  }
  const linhas = fsn.texto.split('\n');
  c.innerHTML = `<div class="fsinfo">${fsn.arquivo ? esc(fsn.arquivo)+' · ' : ''}atualizado em ${esc(dataBR(fsn.em))} · clique numa linha para copiar (em “Senha: …” copia só a senha)</div>
    <div class="fslinhas">${linhas.map((l,i)=>l.trim() ? `<button type="button" class="fsl" data-fs="copiar" data-i="${i}" title="${fisValorLinha(l).rotulo ? 'Copiar só o que vem depois dos dois-pontos' : 'Copiar esta linha'}"><span>${esc(l)}</span><i>${fisValorLinha(l).rotulo ? 'copiar '+esc(fisValorLinha(l).rotulo.toLowerCase()) : 'copiar'}</i></button>` : '<div class="fsvazio"></div>').join('')}</div>
    <div class="mact"><button type="button" class="btn danger left" data-fs="apagar">Apagar</button><button type="button" class="btn" data-fs="editar">Editar</button><button type="button" class="btn" data-fs="arquivo">Trocar pelo .txt</button><button type="button" class="btn primary" data-fs="tudo">Copiar tudo</button></div>`;
}
// "Senha: abc123" copia só "abc123"; linha sem dois-pontos copia inteira
function fisValorLinha(l){ const t = String(l||'').trim(), m = /^([^:]{1,40}?)\s*:\s*(\S.*)$/.exec(t); return m ? { rotulo:m[1].trim(), valor:m[2].trim() } : { rotulo:'', valor:t }; }
async function fisCopiar(t, msg){
  try{ await navigator.clipboard.writeText(t); }
  catch(e){ const x = document.createElement('textarea'); x.value = t; document.body.append(x); x.select(); document.execCommand('copy'); x.remove(); }
  toast(msg);
}
async function fisSenhaAcao(o, b){
  if(o==='fechar') return fisFecharSenhas();
  if(o==='copiar'){ const v = fisValorLinha(fsn.texto.split('\n')[+b.dataset.i]); return fisCopiar(v.valor, v.rotulo ? 'Copiado: '+v.rotulo : 'Linha copiada'); }
  if(o==='tudo') return fisCopiar(fsn.texto, 'Senhas copiadas');
  if(o==='editar'){ fsn.editando = true; return fisDesenharSenhas(); }
  if(o==='cancelar'){ fsn.editando = false; return fisDesenharSenhas(); }
  if(o==='arquivo') return fsn.el.querySelector('#fsArq').click();
  if(o==='salvar') return fisSalvarSenhas(fsn.el.querySelector('#fsTxt').value);
  if(o==='apagar'){
    if(!await confirmar('Apagar as senhas desta empresa?', `O texto salvo de ${fsn.emp} sai do site. O .txt da rede não muda.`, 'Apagar')) return;
    try{ await api('senhas?chave='+encodeURIComponent(fsn.chave), { method:'DELETE' }); }catch(e){ return falha(e); }
    fs.senhas.delete(fsn.chave); toast('Senhas apagadas'); fisFecharSenhas(); fisDesenharTipo();
  }
}
async function fisSalvarSenhas(t, arquivo){
  t = String(t||'').replace(/\r\n/g,'\n').replace(/\s+$/,'');
  if(!t.trim()) return toast('Cole o conteúdo do .txt antes de salvar.');
  try{ const r = await api('senhas', { method:'PUT', body:{ chave:fsn.chave, empresa:fsn.emp, texto:t, arquivo:arquivo || fsn.arquivo || '' } });
    Object.assign(fsn, { texto:t, arquivo:arquivo || fsn.arquivo, em:r.atualizadoEm, editando:false }); }
  catch(e){ return falha(e); }
  fs.senhas.add(fsn.chave); toast('Senhas salvas'); fisDesenharSenhas(); fisDesenharTipo();
}
// .txt do Windows às vezes não é UTF-8: se aparecer caractere estranho, lê de novo como Windows-1252
async function fisLerTxt(f){
  if(f.size > 200*1024) return toast('Arquivo grande demais para um .txt de senhas.');
  const ler = enc => new Promise((ok, erro)=>{ const r = new FileReader(); r.onload = ()=>ok(String(r.result)); r.onerror = erro; r.readAsText(f, enc); });
  let t = await ler('utf-8'); if(t.includes('�')) t = await ler('windows-1252');
  fsn.rascunho = t.replace(/\r\n/g,'\n'); fsn.arquivo = f.name; fsn.editando = true; fisDesenharSenhas();
  toast('Arquivo carregado. Confira e clique em Salvar.');
}

/* =====================================================================
   EDIÇÃO NO SITE
   Cada alteração é aplicada aqui na hora (a tela não espera o servidor) e vai numa fila para o servidor,
   que confere se a linha ainda é a mesma antes de gravar. Se alguém mudou a mesma planilha em outro
   lugar, o servidor recusa e a planilha é recarregada.
   ===================================================================== */
const fisHoje = () => { const [y,m,d] = hojeISO().split('-'); return d+'/'+m+'/'+y; };
let fisFila = Promise.resolve(), fisGer = 0, fisResT = null;
function fisTextoSalvo(){ return fs.salvando ? 'Salvando… · ' : fs.erroSalvar ? 'Não salvou · ' : fs.editou ? 'Tudo salvo · ' : ''; }
function fisAtualizarSalvo(){ const el=$('fisSalvo'); if(el){ el.textContent = fisTextoSalvo(); el.className = fs.salvando ? 'sv' : fs.erroSalvar ? 'err' : 'ok'; } }
window.addEventListener('beforeunload', e=>{ if(fs.salvando){ e.preventDefault(); e.returnValue=''; } });

// mesmas regras do servidor (api/fiscal.js), para a tela mudar sem esperar a resposta
function fisAplicar(d, o){
  const aba = n => { const a = d.abas.find(x=>x.nome===n); if(!a) throw new Error(`A aba "${n}" não existe mais.`); return a; };
  if(o.t==='venc'){ d.venc = { ...o.mapa }; d.vencUtil = !!o.util; return; }
  const a = o.t==='aba+' ? null : aba(o.a);
  if(o.t==='cel'){ const l=a.linhas[o.r]; while(l.length<a.cab.length) l.push(''); l[o.c]=o.para; }
  else if(o.t==='lin+') a.linhas.splice(o.pos==null ? a.linhas.length : o.pos, 0, a.cab.map((_,i)=>String(o.linha[i]==null ? '' : o.linha[i])));
  else if(o.t==='lin-') a.linhas.splice(o.r, 1);
  else if(o.t==='ord') a.linhas = o.ordem.map(i=>a.linhas[i]);
  else if(o.t==='cab') a.cab[o.c]=o.para;
  else if(o.t==='col+'){ const p=o.pos==null ? a.cab.length : o.pos; a.cab.splice(p,0,o.nome); a.linhas.forEach(l=>{ while(l.length<p) l.push(''); l.splice(p,0,''); }); }
  else if(o.t==='col-'){ a.cab.splice(o.c,1); a.linhas.forEach(l=>l.splice(o.c,1)); }
  else if(o.t==='aba+'){ if(d.abas.some(x=>x.nome===o.a)) throw new Error(`Já existe uma aba chamada "${o.a}".`); if(d.abas.length>=40) throw new Error('Limite de 40 abas. Exclua uma aba antiga antes de criar outra.');
    d.abas.push({ nome:o.a, titulo:o.titulo.slice(), cab:o.cab.slice(), linhas:o.linhas.map(l=>l.slice()) }); }
  else if(o.t==='tit') a.titulo = o.titulo.slice();
  else if(o.t==='aba~'){ if(o.para!==a.nome && d.abas.some(x=>x.nome===o.para)) throw new Error(`Já existe uma aba chamada "${o.para}".`); a.nome=o.para; }
  else if(o.t==='aba-'){ if(d.abas.length<2) throw new Error('A planilha precisa ter pelo menos uma aba.'); d.abas.splice(d.abas.indexOf(a),1); }
}
/* ---------- desfazer / refazer (Ctrl+Z / Ctrl+Y) ----------
   cada alteração guarda as operações que a desfazem; desfazer também é uma alteração salva normalmente */
function fisInverso(d, o){
  if(o.t==='venc') return { t:'venc', mapa:{ ...(d.venc||{}) }, util:!!d.vencUtil, rot:'Desfeito · '+String(o.rot||'').replace(/^(Desfeito|Refeito) · /,'') };
  const a = o.t==='aba+' ? null : d.abas.find(x=>x.nome===o.a); if(o.t!=='aba+' && !a) return null;
  const rot = 'Desfeito · '+String(o.rot||'').replace(/^(Desfeito|Refeito) · /,'');
  if(o.t==='cel'){ const l = a.linhas[o.r]; if(!l) return null; const depois = l.slice(); while(depois.length<a.cab.length) depois.push(''); depois[o.c] = o.para;
    return { t:'cel', a:o.a, r:o.r, c:o.c, antes:depois, para:l[o.c]||'', rot }; }
  if(o.t==='lin+'){ const pos = o.pos==null ? a.linhas.length : o.pos; return { t:'lin-', a:o.a, r:pos, antes:a.cab.map((_,i)=>String(o.linha[i]==null ? '' : o.linha[i])), rot }; }
  if(o.t==='lin-'){ const l = a.linhas[o.r]; return l && l.some(Boolean) ? { t:'lin+', a:o.a, pos:o.r, linha:l.slice(), rot } : null; }
  if(o.t==='cab') return { t:'cab', a:o.a, c:o.c, de:o.para, para:o.de, rot };
  if(o.t==='col+') return { t:'col-', a:o.a, c:o.pos==null ? a.cab.length : o.pos, de:o.nome, rot };
  if(o.t==='ord'){ const inv = []; o.ordem.forEach((v,k)=>{ inv[v] = k; }); return { t:'ord', a:o.a, ordem:inv, col:o.col, rot }; }
  if(o.t==='aba+') return { t:'aba-', a:o.a, rot };
  if(o.t==='aba~') return { t:'aba~', a:o.para, para:o.a, rot };
  if(o.t==='tit') return { t:'tit', a:o.a, titulo:a.titulo.slice(), rot };
  if(o.t==='aba-') return { t:'aba+', a:o.a, titulo:a.titulo.slice(), cab:a.cab.slice(), linhas:a.linhas.map(l=>a.cab.map((_,i)=>l[i]||'')), rot }; // volta no fim da barra de abas
  if(o.t==='col-'){ // recria a coluna e devolve o conteúdo de cada linha
    const grupo = [{ t:'col+', a:o.a, pos:o.c, nome:o.de, rot }];
    a.linhas.forEach((l,r)=>{ const v = l[o.c]||''; if(!v) return; const antes = l.slice(); antes.splice(o.c, 1); while(antes.length<o.c) antes.push(''); antes.splice(o.c, 0, ''); // a linha logo depois de recriar a coluna (vazia)
      grupo.push({ t:'cel', a:o.a, r, c:o.c, antes, para:v, rot }); });
    return grupo; }
  return null;
}
function fisHist(tipo){ const v = fisVersao(); fs.hist = fs.hist || {};
  if(!fs.hist[tipo] || fs.hist[tipo].v!==(v && v.id)) fs.hist[tipo] = { v:v && v.id, undo:[], redo:[] }; return fs.hist[tipo]; }
function fisDesfazer(refazer){
  if(!fisPodeEditar()) return;
  const H = fisHist(fs.tipo), pilha = refazer ? H.redo : H.undo, ent = pilha.pop();
  if(!ent) return toast(refazer ? 'Nada para refazer.' : 'Nada para desfazer.');
  if(!ent.ops) return toast('Essa alteração não pode ser desfeita.');
  const ops = ent.ops.map(o=>({ ...o, rot:(refazer ? 'Refeito · ' : 'Desfeito · ')+String(o.rot||'').replace(/^(Desfeito|Refeito) · /,'') }));
  const ult = ops[ops.length-1], alvo = ult.t==='aba-' ? null : ult.t==='aba~' ? ult.para : ult.a;
  fisMudar(ops, ()=>{ fs.aba[fs.tipo] = alvo; fs.sel = null; fs.selFim = null; }, refazer ? 'refazer' : 'desfazer');
  // seleciona a(s) célula(s) que voltaram
  const cels = ops.filter(o=>o.t==='cel');
  if(cels.length && fisTd(cels[0].r, cels[0].c)){ fisSel(cels[0].r, cels[0].c);
    if(cels.length>1){ const z = cels[cels.length-1]; if(fisTd(z.r, z.c)) fisSel(z.r, z.c, false, true); } }
  toast((refazer ? 'Refeito' : 'Desfeito')+(cels.length>1 ? ` (${fisN(cels.length)} células)` : ''));
}
function fisMudar(ops, depois, modo){
  const tipo = fs.tipo, v = fisVersao(), D = fs.dados[tipo];
  if(!v || !fisPodeEditar()) return toast('Só a versão atual pode ser editada.');
  const H = fisHist(tipo), inv = [];
  try{ for(const o of ops){ inv.push(fisInverso(v.dados, o)); fisAplicar(v.dados, o); } }catch(e){ return toast(e.message); }
  const ent = { ops: inv.includes(null) ? null : inv.reverse().flat() };
  if(modo==='desfazer') H.redo.push(ent); else { H.undo.push(ent); if(!modo) H.redo = []; }
  if(H.undo.length>200) H.undo.shift();
  fisAnalises = new WeakMap();
  const resumo = fisResumo(v.dados, tipo); v.resumo = resumo; if(D.historico[0]) D.historico[0].resumo = resumo;
  if(depois) depois();
  fs.salvando++; fs.erroSalvar = false; fs.editou = true;
  if(fs.adiar) fs.desenharPend = true; else fisDesenharTipo();
  const ger = fisGer;
  fisFila = fisFila.then(async ()=>{
    if(ger===fisGer) try{
      const r = await api('fiscal', { method:'PATCH', body:{ id:v.id, ops, resumo } });
      v.editadoEm = r.editadoEm; if(D.historico[0] && D.historico[0].id===r.id) D.historico[0].editadoEm = r.editadoEm;
      if(fs.resumos && fs.resumos[tipo] && fs.resumos[tipo].id===r.id) fs.resumos[tipo] = r;
      clearTimeout(fisResT); fisResT = setTimeout(()=>fisCarregarResumos(), 1200);
    }catch(e){
      // a cópia daqui ficou diferente da do servidor: descarta o que estava na fila e busca de novo
      fisGer++; fs.erroSalvar = true; falha(e);
      if(!e.silent){ D.versoes.delete(v.id); if(fs.hist) delete fs.hist[tipo]; await fisCarregarTipo(tipo); }
    }
    fs.salvando--; fisAtualizarSalvo();
  });
  return fisFila;
}
const fisAbaObj = () => { const v=fisVersao(); return v ? v.dados.abas[fisAbaAtual(v)] : null; };
const fisNomeEmp = (a, X, r) => X.emp>=0 ? (a.linhas[r][X.emp]||'') : '';

/* ---------- editor de célula (lista de opções + texto livre) ---------- */
const fed = { el:null, inp:null, lista:null, r:-1, c:-1, aba:'', orig:'', ops:[], vis:[], sel:-1, td:null };
function fisEdEl(){
  if(fed.el) return fed.el;
  const d = document.createElement('div'); d.className='fised'; d.hidden=true;
  d.innerHTML = '<input type="text" autocomplete="off" spellcheck="false" maxlength="2000"><div class="fisedops" role="listbox"></div><div class="fisedpe">Enter salva · Esc cancela · Tab vai para a próxima</div>';
  document.body.append(d);
  fed.el = d; fed.inp = d.querySelector('input'); fed.lista = d.querySelector('.fisedops');
  fed.inp.addEventListener('input', ()=>{ fed.sel=-1; fisEdListar(); });
  fed.inp.addEventListener('keydown', fisEdTecla);
  fed.lista.addEventListener('mousedown', e=>{ const b=e.target.closest('[data-i]'); if(!b) return; e.preventDefault(); fisEdSalvar(fed.vis[+b.dataset.i].v); });
  return d;
}
function fisEdOpcoes(a, X, r, c){
  const l = a.linhas[r], st = X.status.includes(c), out = [], vistos = new Set();
  const add = (v, rot) => { const k = norm(v).trim(); if(vistos.has(k)) return; vistos.add(k);
    const lv = l.slice(); lv[c] = v; out.push({ v, rot: rot || v, cls: st ? (X.P ? X.P.classe(v, lv) : fisClasse(v)) : '' }); };
  if(st){
    if(fs.tipo==='obrigacoes' && X.P){ const h=fisHoje(); add(h, 'Entregue hoje · '+h); }
    if(X.P) (FIS_OPCOES[fs.tipo]||[]).forEach(v=>add(v));
    const cont = new Map(); a.linhas.forEach(x=>X.status.forEach(i=>{ const v=x[i]; if(v && !fisData(v) && v.length<=40) cont.set(v, (cont.get(v)||0)+1); }));
    [...cont.keys()].sort((x,y)=>cont.get(y)-cont.get(x)).slice(0,40).forEach(v=>add(v));
    const lv = l.slice(); lv[c] = ''; add('', 'Em branco'+(X.vazio(lv) ? ' ('+X.vazio(lv)+')' : ''));
  } else {
    // sugestões só nas colunas que repetem valores (responsável, regime, órgão…), não em CNPJ ou observação
    const pessoa = fisColPessoa(a.cab[c]);
    if(pessoa) FIS_PESSOAS.forEach(v=>add(v));
    const cont = new Map(); a.linhas.forEach(x=>{ if(x[c] && x[c].length<=60) cont.set(x[c], (cont.get(x[c])||0)+1); });
    if(pessoa || [...cont.values()].some(n=>n>1)) [...cont.keys()].sort((x,y)=>x.localeCompare(y,'pt-BR')).slice(0,300).forEach(v=>add(v));
    if(pessoa){ out.forEach(o=>{ o.cls = 'pes'; }); add('', 'Em branco'); out[out.length-1].cls = 'pes'; }
  }
  return out;
}
function fisEdListar(){
  const t = fed.inp.value, q = t===fed.orig ? '' : norm(t).trim();
  fed.vis = (q ? fed.ops.filter(o=>norm(o.rot).includes(q)) : fed.ops).slice(0, 80);
  fed.lista.hidden = !fed.vis.length;
  fed.lista.innerHTML = fed.vis.map((o,i)=>`<button type="button" data-i="${i}" class="${i===fed.sel?'on':''}${o.v===fed.orig?' atual':''}">${o.cls ? `<span class="fisst ${o.cls}${o.v?'':' vazio'}">${esc(o.rot)}</span>` : esc(o.rot)}</button>`).join('');
  const on = fed.lista.querySelector('.on'); if(on) on.scrollIntoView({ block:'nearest' });
}
function fisEdPosicionar(){
  if(!fed.el || fed.el.hidden || !fed.td || !fed.td.isConnected) return;
  const rc = fed.td.getBoundingClientRect(), W = innerWidth, H = innerHeight, w = Math.min(Math.max(rc.width, 280), W-16);
  const el = fed.el; el.style.width = w+'px'; el.style.left = Math.max(8, Math.min(rc.left, W-w-8))+'px';
  const abaixo = H - rc.bottom;
  if(abaixo < 240 && rc.top > abaixo){ el.style.top=''; el.style.bottom = (H-rc.top+4)+'px'; el.style.maxHeight = Math.max(140, rc.top-12)+'px'; }
  else { el.style.bottom=''; el.style.top = (rc.bottom+4)+'px'; el.style.maxHeight = Math.max(140, abaixo-12)+'px'; }
}
function fisAbrirEditor(r, c, ini, manter){
  const a = fisAbaObj(); if(!a || !fisPodeEditar()) return;
  const td = $('fisView').querySelector(`.fistab tr[data-r="${r}"] td[data-c="${c}"]`), l = a.linhas[r];
  if(!td || !l) return;
  const X = fisAnalisar(a, fs.tipo);
  fisEdEl();
  if(!manter) fisSel(r, c, false);
  // com várias células selecionadas, o valor escolhido vale para todas
  const R = manter ? fisRange() : null, multi = R && R.rows.length*R.cols.length > 1 ? R : null;
  Object.assign(fed, { r, c, aba:a.nome, orig:l[c]||'', td, ops:fisEdOpcoes(a, X, r, c), sel:-1, multi });
  fed.el.querySelector('.fisedpe').textContent = multi ? `Vale para as ${fisN(multi.rows.length*multi.cols.length)} células selecionadas · Esc cancela` : 'Enter salva · Esc cancela · Tab vai para a próxima';
  fed.el.classList.toggle('multi', !!multi);
  fed.inp.value = ini==null ? fed.orig : ini; // começar a digitar numa célula selecionada troca o conteúdo, como no Excel
  const emp = fisNomeEmp(a, X, r);
  fed.inp.placeholder = a.cab[c] + (emp && c!==X.emp ? ' · '+emp : '');
  fisEdListar();
  fed.el.hidden = false; td.classList.add('editando');
  fisEdPosicionar();
  fed.inp.focus(); if(ini==null) fed.inp.select(); else fed.inp.setSelectionRange(fed.inp.value.length, fed.inp.value.length);
}
function fisFecharEditor(salvar){
  if(!fed.el || fed.el.hidden) return;
  if(salvar) return fisEdSalvar(fed.inp.value);
  if(document.activeElement===fed.inp) fed.inp.blur(); // devolve o teclado para a tabela (setas)
  fed.el.hidden = true; if(fed.td) fed.td.classList.remove('editando'); fed.td = null;
}
function fisEdSalvar(val){
  const { r, c, aba, multi } = fed; fisFecharEditor(false);
  if(multi) fisSalvarVarias(aba, multi.rows.flatMap(rr=>multi.cols.map(cc=>({ r:rr, c:cc, para:val }))));
  else fisSalvarCel(aba, r, c, val);
}
const fisSalvarCel = (aba, r, c, val) => fisSalvarVarias(aba, [{ r, c, para:val }]);
// várias células de uma vez (colar, apagar, aplicar um status na seleção): uma alteração por célula, salvas juntas
function fisSalvarVarias(aba, lista){
  const v = fisVersao(), a = v && v.dados.abas.find(x=>x.nome===aba); if(!a) return;
  const X = fisAnalisar(a, fs.tipo), atual = new Map(), ops = [];
  for(const { r, c, para:p0 } of lista){
    const base = atual.get(r) || a.linhas[r]; if(!base || c<0 || c>=a.cab.length) continue;
    const para = String(p0==null ? '' : p0).replace(/\s+/g,' ').trim();
    if(para === (base[c]||'')) continue;
    const novo = base.slice(); while(novo.length<a.cab.length) novo.push(''); novo[c] = para; atual.set(r, novo);
    const emp = fisNomeEmp(a, X, r);
    ops.push({ t:'cel', a:aba, r, c, antes:base.slice(), para, rot:(emp && c!==X.emp ? emp+' · ' : '')+a.cab[c] });
  }
  if(!ops.length) return;
  if(ops.length>3000) return toast('Muitas células de uma vez (máx. 3.000). Selecione menos.');
  fisMudar(ops);
  if(ops.length>1) toast(`${fisN(ops.length)} células alteradas`);
}
function fisEdTecla(e){
  if(/^(Arrow(Up|Down)|Enter|Escape|Tab)$/.test(e.key)) e.stopPropagation(); // não chega no atalho da tabela
  const valor = () => fed.sel>=0 ? fed.vis[fed.sel].v : fed.inp.value;
  // com lista de opções, ↑ ↓ andam na lista; sem lista, salvam e vão para a célula de cima/baixo (como no Excel)
  if((e.key==='ArrowDown' || e.key==='ArrowUp') && fed.vis.length && !fed.lista.hidden){ e.preventDefault();
    fed.sel = e.key==='ArrowDown' ? Math.min(fed.vis.length-1, fed.sel+1) : Math.max(-1, fed.sel-1); fisEdListar(); }
  else if(e.key==='ArrowDown' || e.key==='ArrowUp'){ e.preventDefault(); fisEdSalvar(valor()); fisMover(e.key==='ArrowDown' ? 1 : -1, 0); }
  else if(e.key==='Enter'){ e.preventDefault(); fisEdSalvar(valor()); fisMover(e.shiftKey ? -1 : 1, 0); }
  else if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); fisFecharEditor(false); }
  else if(e.key==='Tab'){ e.preventDefault(); fisEdSalvar(valor()); fisMover(0, e.shiftKey ? -1 : 1); }
}

/* ---------- seleção e teclado, como no Excel ----------
   clique seleciona; clicar de novo (ou Enter, F2, ou começar a digitar) edita; setas, Tab e Enter andam;
   Delete apaga; Ctrl+C / Ctrl+V copiam e colam o conteúdo da célula */
const fisTd = (r, c) => $('fisView').querySelector(`.fistab tr[data-r="${r}"] td[data-c="${c}"]`);
function fisRolar(td){
  const sc = td.closest('.fisscroll'); if(!sc) return;
  const th = sc.querySelector('thead'), hh = th ? th.offsetHeight : 0, t = td.getBoundingClientRect(), s = sc.getBoundingClientRect();
  if(t.top < s.top+hh) sc.scrollTop -= s.top+hh - t.top; else if(t.bottom > s.bottom) sc.scrollTop += t.bottom - s.bottom;
  if(t.left < s.left) sc.scrollLeft -= s.left - t.left; else if(t.right > s.right) sc.scrollLeft += t.right - s.right;
  // a tabela não rola por dentro (só a página): desconta a barra do topo e a linha de títulos fixa
  const topo = fisTopo() + hh, t2 = td.getBoundingClientRect();
  if(t2.top < topo+4) scrollBy(0, t2.top-topo-8); else if(t2.bottom > innerHeight-4) scrollBy(0, t2.bottom-innerHeight+24);
}
// altura da barra fixa do topo do site
const fisTopo = () => { const el = document.querySelector('.top'); const r = el ? el.getBoundingClientRect() : null; return r && r.bottom>0 ? r.bottom : 0; };
// linha de títulos fixa no topo enquanto a página rola (como "congelar painéis" no Excel)
function fisFixarCab(){
  const sc = $('fisView') && $('fisView').querySelector('.fisscroll'); if(!sc || $('v-fiscal').hidden) return;
  const ths = sc.querySelectorAll('thead th'); if(!ths.length) return;
  const r = sc.getBoundingClientRect(), hh = ths[0].offsetHeight;
  // o site tem zoom de 90% em telas grandes: as medidas da tela vêm com zoom, o deslocamento é aplicado sem
  const z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  const off = Math.max(0, Math.min(fisTopo() - r.top, r.height - ths[0].getBoundingClientRect().height*2)) / z;
  const tr = off ? `translateY(${off}px)` : '';
  ths.forEach(th=>{ if(th.style.transform!==tr) th.style.transform = tr; });
  sc.classList.toggle('cabfixo', !!off);
}
addEventListener('scroll', fisFixarCab, { passive:true });
addEventListener('resize', fisFixarCab);
// fs.sel = célula ativa (onde a seleção começou); fs.selFim = a outra ponta, quando há várias células selecionadas
function fisSel(r, c, rolar=true, estender=false){
  if(estender && fisSelOk()) fs.selFim = { r, c };
  else { fs.sel = { r, c, aba:fs.aba[fs.tipo], tipo:fs.tipo }; fs.selFim = null; }
  fisPintarSel();
  if(rolar){ const td = fisTd(r, c); if(td) fisRolar(td); }
}
const fisSelOk = () => !!(fs.sel && fs.sel.tipo===fs.tipo && fs.sel.aba===fs.aba[fs.tipo] && fisTd(fs.sel.r, fs.sel.c));
const fisLinhasVis = () => [...$('fisView').querySelectorAll('.fistab tbody tr[data-r]')].map(t=>+t.dataset.r);
// retângulo selecionado, na ordem em que as linhas aparecem na tela (com filtros e classificação)
function fisRange(){
  if(!fisSelOk()) return null;
  const vis = fisLinhasVis(), f = fs.selFim || fs.sel;
  const p1 = vis.indexOf(fs.sel.r); let p2 = vis.indexOf(f.r); if(p2<0) p2 = p1;
  const c1 = Math.min(fs.sel.c, f.c), c2 = Math.max(fs.sel.c, f.c);
  return { rows: vis.slice(Math.min(p1,p2), Math.max(p1,p2)+1), cols: Array.from({ length:c2-c1+1 }, (_,k)=>c1+k) };
}
function fisPintarSel(){
  $('fisView').querySelectorAll('.fistab td.sel, .fistab td.rng').forEach(x=>x.classList.remove('sel','rng'));
  if(!fisSelOk()) return;
  const R = fisRange();
  if(R && R.rows.length*R.cols.length > 1) R.rows.forEach(r=>R.cols.forEach(c=>{ const td = fisTd(r, c); if(td) td.classList.add('rng'); }));
  fisTd(fs.sel.r, fs.sel.c).classList.add('sel');
}
function fisMover(dr, dc, estender){
  const a = fisAbaObj(); if(!a || !fs.sel) return;
  const vis = fisLinhasVis(); if(!vis.length) return;
  const de = estender ? (fs.selFim || fs.sel) : fs.sel;
  let i = vis.indexOf(de.r); if(i<0) i = 0;
  i = Math.max(0, Math.min(vis.length-1, i+dr));
  fisSel(vis[i], Math.max(0, Math.min(a.cab.length-1, de.c+dc)), true, estender);
}
// Ctrl+seta, como no Excel: dentro de um trecho preenchido vai até o fim dele; senão pula para a próxima célula preenchida
// (ou para a borda da tabela, se não houver mais nenhuma). Com Shift, seleciona até lá.
function fisSalto(dr, dc, estender){
  const a = fisAbaObj(); if(!a || !fs.sel) return;
  const vis = fisLinhasVis(), de = estender ? (fs.selFim || fs.sel) : fs.sel;
  const ok = (i, c) => i>=0 && i<vis.length && c>=0 && c<a.cab.length;
  const tem = (i, c) => !!String(a.linhas[vis[i]][c]||'').trim();
  const i0 = vis.indexOf(de.r); if(i0<0) return;
  let i = i0+dr, c = de.c+dc;
  if(!ok(i, c)) return;
  if(tem(i0, de.c) && tem(i, c)) while(ok(i+dr, c+dc) && tem(i+dr, c+dc)){ i += dr; c += dc; }
  else { while(ok(i, c) && !tem(i, c)){ i += dr; c += dc; } if(!ok(i, c)){ i -= dr; c -= dc; } }
  fisSel(vis[i], c, true, estender);
}
// um campo de texto visível com o cursor (os de janelas fechadas não contam)
const fisCampoAtivo = () => { const el = document.activeElement; return !!(el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && el.offsetParent!==null); };
const fisTeclado = () => !$('v-fiscal').hidden && fs.tipo && fisPodeEditar() && (!fed.el || fed.el.hidden) && !document.querySelector('.modal:not([hidden])')
  && !fisCampoAtivo() && fisSelOk();
document.addEventListener('keydown', e=>{
  if((e.ctrlKey || e.metaKey) && !e.altKey && /^[zy]$/i.test(e.key) && !$('v-fiscal').hidden && fs.tipo && fisPodeEditar()
     && (!fed.el || fed.el.hidden) && !document.querySelector('.modal:not([hidden])') && !fisCampoAtivo()){
    e.preventDefault(); return fisDesfazer(/y/i.test(e.key) || e.shiftKey);
  }
  if(!fisTeclado()) return;
  const { r, c } = fs.sel, k = e.key, mod = e.ctrlKey || e.metaKey || e.altKey;
  const mov = { ArrowDown:[1,0], ArrowUp:[-1,0], ArrowRight:[0,1], ArrowLeft:[0,-1] }[k];
  if(mov && (e.ctrlKey || e.metaKey) && !e.altKey){ e.preventDefault(); return fisSalto(...mov, e.shiftKey); }
  if(mov && !mod){ e.preventDefault(); return fisMover(...mov, e.shiftKey); }
  if((k==='Home' || k==='End') && (e.ctrlKey || e.metaKey)){ e.preventDefault(); const vis = fisLinhasVis(), a = fisAbaObj(); if(!vis.length || !a) return;
    return k==='Home' ? fisSel(vis[0], 0, true, e.shiftKey) : fisSel(vis[vis.length-1], a.cab.length-1, true, e.shiftKey); }
  if((k==='a' || k==='A') && (e.ctrlKey || e.metaKey)){ e.preventDefault(); const vis = fisLinhasVis(), a = fisAbaObj(); if(!vis.length || !a) return;
    fs.sel = { r:vis[0], c:0, aba:fs.aba[fs.tipo], tipo:fs.tipo }; fs.selFim = { r:vis[vis.length-1], c:a.cab.length-1 }; return fisPintarSel(); }
  if(k==='Tab'){ e.preventDefault(); return fisMover(0, e.shiftKey ? -1 : 1); }
  if(k==='Enter' || k==='F2'){ e.preventDefault(); return fisAbrirEditor(r, c, null, true); }
  if(k==='Home' && !mod){ e.preventDefault(); return fisMover(0, -999, e.shiftKey); }
  if(k==='End' && !mod){ e.preventDefault(); return fisMover(0, 999, e.shiftKey); }
  if(k==='Delete' || k==='Backspace'){ e.preventDefault(); const R = fisRange();
    return fisSalvarVarias(fs.aba[fs.tipo], R.rows.flatMap(rr=>R.cols.map(cc=>({ r:rr, c:cc, para:'' })))); }
  if(k==='Escape'){ fs.sel = null; fs.selFim = null; return fisPintarSel(); }
  if(k.length===1 && !mod){ e.preventDefault(); return fisAbrirEditor(r, c, k, true); }
});
document.addEventListener('copy', e=>{
  if(!fisTeclado() || String(getSelection())) return;
  const a = fisAbaObj(), R = fisRange(); if(!a || !R) return;
  // copia como o Excel: colunas separadas por tab e linhas por quebra de linha (dá para colar no Excel)
  e.preventDefault(); e.clipboardData.setData('text/plain', R.rows.map(r=>R.cols.map(c=>a.linhas[r][c]||'').join('\t')).join('\r\n'));
  const n = R.rows.length*R.cols.length; toast(n>1 ? `${fisN(n)} células copiadas` : 'Célula copiada');
});
document.addEventListener('paste', e=>{
  if(!fisTeclado()) return;
  const linhas = (e.clipboardData.getData('text/plain') || '').replace(/\r?\n$/, '').split(/\r?\n/).map(l=>l.split('\t'));
  const R = fisRange(), vis = fisLinhasVis(), a = fisAbaObj(); if(!R || !a) return;
  e.preventDefault();
  let lista = [];
  if(linhas.length===1 && linhas[0].length===1) // um valor só: preenche toda a seleção
    lista = R.rows.flatMap(r=>R.cols.map(c=>({ r, c, para:linhas[0][0] })));
  else { // um bloco: cola a partir do canto de cima à esquerda da seleção
    const p0 = vis.indexOf(R.rows[0]), c0 = R.cols[0];
    linhas.forEach((l,i)=>{ const r = vis[p0+i]; if(r==null) return; l.forEach((v,j)=>{ if(c0+j < a.cab.length) lista.push({ r, c:c0+j, para:v }); }); });
    const ult = vis[Math.min(vis.length-1, p0+linhas.length-1)]; fs.selFim = { r:ult, c:Math.min(a.cab.length-1, c0+Math.max(...linhas.map(l=>l.length))-1) };
  }
  fisSalvarVarias(fs.aba[fs.tipo], lista);
});
// abre no mousedown (e não no click) porque salvar a célula anterior redesenha a tabela
document.addEventListener('mousedown', e=>{
  const aberto = fed.el && !fed.el.hidden;
  if(aberto && fed.el.contains(e.target)) return;
  if(e.target.closest && e.target.closest('.fisolho')) return; // o olhinho abre as senhas, não seleciona a célula
  const td = e.target.closest && e.target.closest('#fisView .fistab.ed td[data-c]');
  const alvo = td ? { r:+td.parentElement.dataset.r, c:+td.dataset.c } : null;
  // clique fora de uma célula (num botão, por ex.): a tabela só é redesenhada depois do clique, senão o botão some antes
  const jaSel = alvo && !aberto && fisSelOk() && !fs.selFim && fs.sel.r===alvo.r && fs.sel.c===alvo.c;
  if(aberto){ fs.adiar = !alvo; fisFecharEditor(true); }
  if(alvo && e.button===0){ e.preventDefault();
    const at = document.activeElement; if(at && at!==document.body && /^(INPUT|SELECT|TEXTAREA)$/.test(at.tagName)) at.blur();
    // clique seleciona; clicar de novo na mesma célula edita (no celular, sem teclado, já edita no primeiro toque)
    // Shift+clique estende a seleção; clicar e arrastar seleciona várias células
    if(e.shiftKey && fisSelOk()) fisSel(alvo.r, alvo.c, false, true);
    else if(jaSel || matchMedia('(hover:none)').matches) fisAbrirEditor(alvo.r, alvo.c);
    else { fisSel(alvo.r, alvo.c, false); fs.arrastando = true; } }
}, true);
document.addEventListener('mousemove', e=>{
  if(!fs.arrastando) return;
  if(!(e.buttons & 1)){ fs.arrastando = false; return; }
  const td = e.target.closest && e.target.closest('#fisView .fistab.ed td[data-c]'); if(!td) return;
  const r = +td.parentElement.dataset.r, c = +td.dataset.c, f = fs.selFim || fs.sel;
  if(!fs.sel) return;
  if(r===fs.sel.r && c===fs.sel.c){ if(fs.selFim){ fs.selFim = null; fisPintarSel(); } return; } // voltou para a célula inicial
  if(f.r!==r || f.c!==c) fisSel(r, c, false, true);
});
document.addEventListener('mouseup', ()=>{ fs.arrastando = false; if(!fs.adiar) return; fs.adiar = false;
  setTimeout(()=>{ if(fs.desenharPend){ fs.desenharPend = false; if(fs.dados[fs.tipo]) fisDesenharTipo(); } }, 0); });
document.addEventListener('scroll', e=>{ if(fed.el && !fed.el.contains(e.target)) fisEdPosicionar(); }, true);
window.addEventListener('resize', ()=>fisEdPosicionar());

/* ---------- janela genérica do fiscal ---------- */
function fisModal(titulo, sub, html, ok='Salvar', nao='Cancelar'){
  return new Promise(res=>{
    $('fisMT').textContent = titulo; $('fisMS').textContent = sub || ''; $('fisMS').hidden = !sub;
    $('fisMC').innerHTML = html; $('fisMOk').textContent = ok; $('fisMOk').hidden = !ok; $('fisMNo').textContent = nao;
    $('mFis').hidden = false;
    const f = $('fFis');
    const tecla = e => { if(e.key==='Escape' && $('mConf').hidden) fim(false); };
    const fim = v => { if($('mFis').contains(document.activeElement)) document.activeElement.blur(); $('mFis').hidden = true; f.onsubmit = null; $('fisMNo').onclick = null; $('fisMC').onclick = null; document.removeEventListener('keydown', tecla); res(v); };
    f.onsubmit = e => { e.preventDefault(); fim(true); };
    $('fisMNo').onclick = () => fim(false);
    $('fisMC').onclick = e => { const b = e.target.closest('[data-acao]'); if(b){ e.preventDefault(); fim(b.dataset.acao); } };
    document.addEventListener('keydown', tecla);
    setTimeout(()=>{ const i = $('fisMC').querySelector('input:not([type=checkbox]),select'); if(i){ i.focus(); if(i.select) i.select(); } }, 50);
  });
}
const fisVal = sel => { const el = $('fisMC').querySelector(sel); return el ? (el.type==='checkbox' ? el.checked : String(el.value).replace(/\s+/g,' ').trim()) : ''; };

/* ---------- empresas ---------- */
async function fisNovaLinha(){
  const a = fisAbaObj(); if(!a) return;
  const X = fisAnalisar(a, fs.tipo);
  let cols = a.cab.map((_,i)=>i).filter(i=>!X.status.includes(i));
  if(X.emp>=0) cols = [X.emp, ...cols.filter(i=>i!==X.emp)];
  cols = cols.slice(0, 14);
  const html = cols.map(i=>{ const pes = fisColPessoa(a.cab[i]), vs = [...new Set([...(pes ? FIS_PESSOAS : []), ...a.linhas.map(l=>l[i]).filter(v=>v && v.length<=60)])];
      const rep = pes || vs.length < a.linhas.filter(l=>l[i]).length;
      return `<label class="fld"><span>${esc(a.cab[i])}${i===X.emp?' *':''}</span><input data-c="${i}" maxlength="300"${rep?` list="fisDl${i}"`:''}>${rep?`<datalist id="fisDl${i}">${(pes ? vs : vs.sort((x,y)=>x.localeCompare(y,'pt-BR'))).map(v=>`<option value="${esc(v)}">`).join('')}</datalist>`:''}</label>`; }).join('');
  if(!await fisModal('Nova empresa', `Entra no fim da aba ${a.nome}. As colunas de situação começam em branco e você muda direto na tabela.`, html, 'Adicionar')) return;
  const linha = a.cab.map((_,i)=>fisVal(`[data-c="${i}"]`) || '');
  const nome = X.emp>=0 ? linha[X.emp] : linha.find(Boolean);
  if(!nome) return toast('Preencha o nome da empresa.');
  fisMudar([{ t:'lin+', a:a.nome, linha, rot:'Empresa adicionada · '+nome }], ()=>{ if(fisTemFiltro()) fisLimparFiltros(); });
  toast(nome+' adicionada em '+a.nome);
  // leva até a linha nova
  setTimeout(()=>{ const tr = $('fisView').querySelector(`.fistab tr[data-r="${a.linhas.length-1}"]`); if(tr) tr.scrollIntoView({ block:'center', behavior:'smooth' }); }, 60);
}
async function fisRemoverLinha(r){
  const a = fisAbaObj(); if(!a || !a.linhas[r]) return;
  const X = fisAnalisar(a, fs.tipo), nome = fisNomeEmp(a, X, r) || a.linhas[r].filter(Boolean).slice(0,2).join(' · ');
  if(!await confirmar('Remover empresa desta aba?', `${nome} sai da aba ${a.nome}. As outras abas (meses) não mudam.`, 'Remover')) return;
  fisMudar([{ t:'lin-', a:a.nome, r, antes:a.linhas[r].slice(), rot:'Empresa removida · '+nome }]);
}

/* ---------- novo mês ---------- */
const FIS_MES_RX = ['janeiro','fevereiro','mar[cç]o','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
// troca o mês de um texto ("OUTUBRO 2026" → "NOVEMBRO 2026", "102026" → "112026", "10.2026" → "11.2026")
function fisTrocarMes(txt, de, para){
  const [y0,m0] = de.split('-').map(Number), [y1,m1] = para.split('-').map(Number);
  let t = String(txt), mudou = false;
  const rx = new RegExp(FIS_MES_RX[m0-1], 'i');
  if(rx.test(t)){
    t = t.replace(rx, w=>{ const n = MESES_LONGO[m1-1]; return w===w.toUpperCase() ? n.toUpperCase() : w[0]===w[0].toUpperCase() ? n[0].toUpperCase()+n.slice(1) : n; });
    if(y0!==y1) t = t.replace(new RegExp('\\b'+y0+'\\b'), String(y1));
    mudou = true;
  } else {
    t = t.replace(new RegExp('(^|\\D)(0?'+m0+')([.\\-/ ]?)'+y0+'(?=\\D|$)'), (_, a, m, s)=>{ mudou = true; return a + String(m1).padStart(m.length,'0') + s + y1; });
  }
  return mudou ? t : null;
}
// valores que continuam no mês seguinte (o resto da coluna de situação volta para em branco)
const FIS_FIXO = /dispens|desobrig|sem i\.? ?e|i\.? ?e\.? baixad|baixad|matriz|simples|^n\/?a$|nao se aplica|isent|inativ|suspens|nao e nossa|encerrad|cancelad|debito automatic/;
async function fisNovoMes(){
  const v = fisVersao(); if(!v) return;
  const abas = v.dados.abas;
  if(abas.length>=40) return toast('Limite de 40 abas. Exclua uma aba antiga (em “Colunas e aba”) antes de criar outra.');
  // a base é a aba do mês mais recente (ou a aberta, se nenhuma tiver mês no nome)
  let base = abas[fisAbaAtual(v)], bm = fisMesDaAba(base.nome);
  abas.forEach(a=>{ const m = fisMesDaAba(a.nome); if(m && (!bm || m>bm)){ bm=m; base=a; } });
  const prox = bm ? mesMais(bm, 1) : null;
  const sug = prox ? (fisTrocarMes(base.nome, bm, prox) || nomeMes(prox)) : '';
  const html = `<label class="fld"><span>Nome da aba *</span><input id="fisNmNome" maxlength="60" value="${esc(sug)}" required></label>
    <label class="fld"><span>Copiar as empresas da aba</span><select id="fisNmBase">${abas.map(a=>`<option${a===base?' selected':''}>${esc(a.nome)}</option>`).join('')}</select></label>
    <label class="chk"><input type="checkbox" id="fisNmLimpa" checked><span>Começar as situações em branco<small>Enviado, apurado, datas de entrega etc. voltam para em branco. Dispensada, Sem I.E, Matriz, Simples, Suspensa, Não é nossa e Débito automático continuam.</small></span></label>
    <label class="chk"><input type="checkbox" id="fisNmObs"><span>Apagar também as observações<small>Colunas cujo título começa com “Observ”.</small></span></label>`;
  if(!await fisModal('Novo mês', 'Cria uma aba nova com as mesmas empresas e colunas, pronta para o mês seguinte.', html, 'Criar aba')) return;
  const nome = fisVal('#fisNmNome'), src = abas.find(a=>a.nome===fisVal('#fisNmBase')) || base;
  if(!nome) return toast('Dê um nome para a aba.');
  if(abas.some(a=>a.nome===nome)) return toast(`Já existe uma aba chamada "${nome}".`);
  const X = fisAnalisar(src, fs.tipo), limpa = fisVal('#fisNmLimpa'), obs = fisVal('#fisNmObs');
  const obsCols = src.cab.map((h,i)=>/^observ/.test(norm(h).trim()) ? i : -1).filter(i=>i>=0);
  const linhas = src.linhas.filter((_,i)=>X.valida[i]).map(l=>{ const n = src.cab.map((_,i)=>l[i]||'');
    if(limpa) X.status.forEach(i=>{ if(n[i] && !FIS_FIXO.test(norm(n[i]).trim())) n[i]=''; });
    if(obs) obsCols.forEach(i=>{ n[i]=''; });
    return n; });
  const sm = fisMesDaAba(src.nome), nm = fisMesDaAba(nome);
  if(fs.tipo==='iss') fisPreencherVenc(v.dados, src.cab, linhas, nm);
  const titulo = src.titulo.map(t=> sm && nm ? (fisTrocarMes(t, sm, nm) || t) : t);
  fisMudar([{ t:'aba+', a:nome, titulo, cab:src.cab.slice(), linhas, rot:'Aba criada a partir de '+src.nome }], ()=>{ fs.aba[fs.tipo] = nome; fisLimparFiltros(); });
  toast(`Aba ${nome} criada com ${linhas.length} empresa(s)`);
}

/* ---------- colunas e aba ---------- */
async function fisEditarAba(){
  const v = fisVersao(), a = fisAbaObj(); if(!a) return;
  const obs = a.cab.findIndex(h=>/^observ/.test(norm(h).trim()));
  const posPadrao = obs>=0 ? obs : a.cab.length;
  const html = `<label class="fld"><span>Nome da aba</span><input id="fisEaNome" maxlength="60" value="${esc(a.nome)}"></label>
    <label class="fld"><span>Nova coluna (opcional)</span><input id="fisEaCol" maxlength="120" placeholder="Ex.: uma declaração nova, Responsável, Data de envio"></label>
    <label class="fld"><span>Posição da nova coluna</span><select id="fisEaPos">${a.cab.map((h,i)=>`<option value="${i}"${i===posPadrao?' selected':''}>Antes de ${esc(h)}</option>`).join('')}<option value="${a.cab.length}"${posPadrao===a.cab.length?' selected':''}>No fim</option></select></label>
    <label class="fld"><span>Apagar uma coluna (opcional)</span><select id="fisEaDel"><option value="">Nenhuma</option>${a.cab.map((h,i)=>`<option value="${i}">${esc(h)}</option>`).join('')}</select></label>
    <div style="margin-top:6px"><button type="button" class="btn danger sm" data-acao="excluir"${v.dados.abas.length<2?' disabled title="A planilha precisa ter pelo menos uma aba"':''}>Excluir a aba ${esc(a.nome)}</button></div>
    <small class="hint">Para renomear uma coluna, clique no título dela na tabela e use “Renomear coluna”. As mudanças valem só para esta aba.</small>`;
  const r = await fisModal('Colunas e aba', `Aba ${a.nome}`, html, 'Salvar');
  if(r==='excluir'){
    if(!await confirmar(`Excluir a aba ${a.nome}?`, `As ${a.linhas.length} linha(s) dela saem da planilha. As versões importadas antes continuam no histórico.`, 'Excluir aba')) return;
    return fisMudar([{ t:'aba-', a:a.nome, rot:'Aba excluída' }], ()=>{ fs.aba[fs.tipo] = null; fisLimparFiltros(); });
  }
  if(!r) return;
  const nome = fisVal('#fisEaNome'), col = fisVal('#fisEaCol'), del = fisVal('#fisEaDel');
  let pos = +fisVal('#fisEaPos');
  const ops = [];
  if(del!==''){ const c = +del;
    if(!await confirmar(`Apagar a coluna ${a.cab[c]}?`, `O conteúdo dela some da aba ${a.nome}.`, 'Apagar coluna')) return;
    ops.push({ t:'col-', a:a.nome, c, de:a.cab[c], rot:'Coluna apagada' }); if(c<pos) pos--; }
  if(col) ops.push({ t:'col+', a:a.nome, pos, nome:col, rot:'Coluna criada' });
  if(nome && nome!==a.nome){
    if(v.dados.abas.some(x=>x.nome===nome)) return toast(`Já existe uma aba chamada "${nome}".`);
    ops.push({ t:'aba~', a:a.nome, para:nome, rot:'Aba renomeada' });
    // trocou o mês da aba: troca também no título (ex.: "GUIAS DE ISS - DEZEMBRO 2026" → "… NOVEMBRO 2026")
    const m0 = fisMesDaAba(a.nome), m1 = fisMesDaAba(nome);
    if(m0 && m1 && m0!==m1 && a.titulo.length){ const t = a.titulo.map(x=>fisTrocarMes(x, m0, m1) || x);
      if(t.join()!==a.titulo.join()) ops.push({ t:'tit', a:nome, titulo:t, rot:'Título da aba' }); } }
  if(!ops.length) return;
  const mudouMes = nome && nome!==a.nome && fisMesDaAba(nome) && fisMesDaAba(nome)!==fisMesDaAba(a.nome);
  fisMudar(ops, ()=>{ if(nome && nome!==a.nome) fs.aba[fs.tipo] = nome; });
  // guias de ISS: com a competência nova, os vencimentos são recalculados (vencem no mês seguinte a ela)
  if(fs.tipo==='iss' && mudouMes){ const a2 = fisAbaObj(), X2 = fisAnalisar(a2, fs.tipo), mc = fisColMun(a2), vc = fisColVenc(a2);
    if(mc>=0 && vc>=0){ const mapa = fisMapaVenc(v.dados), comp = fisMesDaAba(a2.nome), util = v.dados.vencUtil!==false, cels = [];
      a2.linhas.forEach((l,r)=>{ if(!X2.valida[r]) return; const dia = mapa[fisMunChave(l[mc])]; if(dia) cels.push({ r, c:vc, para:fisDataVenc(dia, comp, util) }); });
      fisSalvarVarias(a2.nome, cels);
      toast(`Competência ${nomeMes(comp)}: vencimentos recalculados para ${nomeMes(mesMais(comp,1))}`); } }
}
async function fisRenomearCol(c){
  const a = fisAbaObj(); if(!a || c>=a.cab.length) return;
  const html = `<label class="fld"><span>Nome da coluna</span><input id="fisRcNome" maxlength="120" value="${esc(a.cab[c])}" required></label>`;
  if(!await fisModal('Renomear coluna', `Aba ${a.nome}. Colunas chamadas “Status”, “Responsável” e “Empresa” ganham filtros e cores.`, html, 'Salvar')) return;
  const nome = fisVal('#fisRcNome'); if(!nome || nome===a.cab[c]) return;
  fisMudar([{ t:'cab', a:a.nome, c, de:a.cab[c], para:nome, rot:'Coluna renomeada' }]);
}

/* ---------- filtro de coluna, como no Excel (setinha no título) ---------- */
function fisComparar(x, y){
  x = x||''; y = y||''; if(!x || !y) return x ? -1 : y ? 1 : 0; // vazias por último
  const dx = fisData(x), dy = fisData(y); if(dx && dy) return dx<dy ? -1 : dx>dy ? 1 : 0;
  const nx = fisNum(x), ny = fisNum(y); if(!isNaN(nx) && !isNaN(ny)) return nx-ny;
  return x.localeCompare(y, 'pt-BR', { numeric:true, sensitivity:'base' });
}
const ffm = { el:null, c:-1, marc:null, vals:[] };
function fisFecharFiltro(){ if(ffm.el) ffm.el.hidden = true; ffm.c = -1; }
function fisAbrirFiltro(th){
  const c = +th.dataset.c; if(ffm.c===c && ffm.el && !ffm.el.hidden) return fisFecharFiltro();
  const a = fisAbaObj(); if(!a) return;
  fisFecharEditor(true);
  const X = fisAnalisar(a, fs.tipo), ed = fisPodeEditar();
  // os valores que aparecem são os das linhas que passam pelos outros filtros (igual ao Excel)
  const cont = new Map();
  a.linhas.forEach((l,i)=>{ if(!X.valida[i]) return;
    for(const k in fs.colf) if(+k!==c && !fs.colf[k].has(l[k]||'')) return;
    const v = l[c]||''; cont.set(v, (cont.get(v)||0)+1); });
  ffm.vals = [...cont.keys()].sort(fisComparar);
  ffm.marc = new Set(fs.colf[c] ? ffm.vals.filter(v=>fs.colf[c].has(v)) : ffm.vals);
  ffm.c = c;
  if(!ffm.el){
    const d = document.createElement('div'); d.className = 'fised fisfm'; d.hidden = true; document.body.append(d); ffm.el = d;
    d.addEventListener('input', e=>{ if(e.target.matches('.fmq')) fisFiltroLista(); });
    d.addEventListener('change', e=>{ const cb = e.target.closest('input[type=checkbox]'); if(!cb) return;
      const vis = fisFiltroVisiveis();
      if(cb.dataset.todos!=null){ vis.forEach(v=>cb.checked ? ffm.marc.add(v) : ffm.marc.delete(v)); fisFiltroLista(); }
      else { const v = ffm.vals[+cb.dataset.i]; cb.checked ? ffm.marc.add(v) : ffm.marc.delete(v); fisFiltroTodos(); } });
    d.addEventListener('click', e=>{ const b = e.target.closest('[data-fm]'); if(!b) return; const o = b.dataset.fm, c = ffm.c;
      if(o==='az' || o==='za'){ const dir = o==='az' ? 1 : -1; fisFecharFiltro();
        // na versão atual, classifica as linhas de verdade e salva (como no Excel); nas antigas, só a tela
        const a = fisAbaObj();
        if(a && fisPodeEditar()){
          const ordem = a.linhas.map((_,i)=>i).sort((x,y)=>dir*fisComparar(a.linhas[x][c], a.linhas[y][c]) || x-y);
          fs.ord = null; fs.sel = null;
          if(ordem.every((v,i)=>v===i)) return toast('A planilha já está nessa ordem.');
          fisMudar([{ t:'ord', a:a.nome, ordem, col:a.cab[c], rot:`Classificada por ${a.cab[c]} (${dir>0?'A a Z':'Z a A'})` }]);
          return toast(`Planilha classificada por ${a.cab[c]} (${dir>0?'crescente':'decrescente'})`);
        }
        fs.ord = { c, dir }; return fisDesenharTipo(); }
      if(o==='limpar'){ delete fs.colf[c]; if(fs.ord && fs.ord.c===c) fs.ord = null; fisFecharFiltro(); return fisDesenharTipo(); }
      if(o==='cancelar') return fisFecharFiltro();
      if(o==='renomear'){ fisFecharFiltro(); return fisRenomearCol(c); }
      if(o==='ok'){ const q = norm(d.querySelector('.fmq').value).trim();
        // com busca, como no Excel: fica só o que foi encontrado e está marcado
        const ok = new Set(ffm.vals.filter(v=>ffm.marc.has(v) && (!q || norm(v||'(vazias)').includes(q))));
        if(!ok.size) return toast('Marque pelo menos um valor.');
        if(ok.size===ffm.vals.length) delete fs.colf[c]; else fs.colf[c] = ok;
        fisFecharFiltro(); return fisDesenharTipo(); } });
    d.addEventListener('keydown', e=>{ if(e.key==='Escape'){ e.stopPropagation(); fisFecharFiltro(); } else if(e.key==='Enter'){ e.preventDefault(); d.querySelector('[data-fm=ok]').click(); } });
  }
  const tem = !!fs.colf[c] || (fs.ord && fs.ord.c===c);
  ffm.el.innerHTML = `<div class="fmh">${esc(a.cab[c])}</div>
    <button type="button" class="fmb" data-fm="az">↑ Classificar do menor para o maior (A a Z)</button>
    <button type="button" class="fmb" data-fm="za">↓ Classificar do maior para o menor (Z a A)</button>
    ${tem ? '<button type="button" class="fmb" data-fm="limpar">✕ Limpar filtro desta coluna</button>' : ''}
    ${ed ? '<button type="button" class="fmb" data-fm="renomear">✎ Renomear coluna</button>' : ''}
    <input class="fmq" type="search" placeholder="Pesquisar" autocomplete="off">
    <div class="fml"></div>
    <div class="fmact"><button type="button" class="btn sm" data-fm="cancelar">Cancelar</button><button type="button" class="btn sm primary" data-fm="ok">OK</button></div>`;
  fisFiltroLista();
  const rc = th.getBoundingClientRect(), w = Math.min(290, innerWidth-16);
  Object.assign(ffm.el.style, { width:w+'px', left:Math.max(8, Math.min(rc.left, innerWidth-w-8))+'px', top:(rc.bottom+4)+'px', bottom:'', maxHeight:Math.max(200, innerHeight-rc.bottom-12)+'px' });
  // pouco espaço embaixo: rola a página para o menu caber inteiro
  if(innerHeight-rc.bottom < 420){ const d = Math.min(420-(innerHeight-rc.bottom), rc.top-70); if(d>0){ scrollBy(0, d); ffm.el.style.top = (rc.bottom-d+4)+'px'; ffm.el.style.maxHeight = (innerHeight-rc.bottom+d-12)+'px'; } }
  ffm.el.hidden = false;
  if(!matchMedia('(hover:none)').matches) ffm.el.querySelector('.fmq').focus();
}
function fisFiltroVisiveis(){ const q = norm(ffm.el.querySelector('.fmq').value).trim(); return q ? ffm.vals.filter(v=>norm(v||'(vazias)').includes(q)) : ffm.vals; }
function fisFiltroTodos(){ const vis = fisFiltroVisiveis(), cb = ffm.el.querySelector('[data-todos]'); if(!cb) return;
  const n = vis.filter(v=>ffm.marc.has(v)).length; cb.checked = n===vis.length && n>0; cb.indeterminate = n>0 && n<vis.length; }
function fisFiltroLista(){
  const vis = new Set(fisFiltroVisiveis());
  ffm.el.querySelector('.fml').innerHTML = `<label class="fmi todos"><input type="checkbox" data-todos> (Selecionar tudo)</label>`
    + ffm.vals.map((v,i)=>vis.has(v) ? `<label class="fmi"><input type="checkbox" data-i="${i}"${ffm.marc.has(v)?' checked':''}> ${v ? esc(v) : '<i>(Vazias)</i>'}</label>` : '').join('')
    + (vis.size ? '' : '<div class="fmv">Nada encontrado</div>');
  fisFiltroTodos();
}
document.addEventListener('mousedown', e=>{ if(ffm.el && !ffm.el.hidden && !ffm.el.contains(e.target) && !e.target.closest('.fistab th[data-c]')) fisFecharFiltro(); }, true);

/* ---------- histórico de alterações, Excel e planilha do zero ---------- */
async function fisLog(){
  const tipo = fs.tipo; let rs;
  try{ rs = await api('fiscal?log='+tipo); }catch(e){ return falha(e); }
  const html = rs.length ? `<ul class="fislog">${rs.map(x=>`<li><small>${esc(dataBR(x.em))} · ${esc(x.aba||'')}</small><b>${esc(x.rotulo||x.op)}</b>${x.op==='cel'||x.op==='cab'||x.op==='aba~' ? `<span><s>${esc(x.de||'(vazio)')}</s> → ${esc(x.para||'(vazio)')}</span>` : x.para ? `<span>${esc(x.para)}</span>` : x.de ? `<span><s>${esc(x.de)}</s></span>` : ''}</li>`).join('')}</ul>`
    : '<div class="nodata">Nenhuma alteração feita no site ainda.</div>';
  await fisModal('Alterações', FIS_TIPOS[tipo].nome+': o que foi mudado aqui no site (as mais recentes primeiro).', html, '', 'Fechar');
}
async function fisBaixar(){
  const v = fisVersao(); if(!v) return;
  try{ await carregarXLSX(); }catch(e){ return falha(e); }
  const wb = XLSX.utils.book_new(), usados = new Set();
  v.dados.abas.forEach(a=>{
    const aoa = [...a.titulo.map(t=>[t]), ...(a.titulo.length ? [[]] : []), a.cab, ...a.linhas];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = a.cab.map((h,i)=>({ wch: Math.min(45, Math.max(6, h.length+2, ...a.linhas.slice(0,400).map(l=>String(l[i]||'').length+1))) }));
    let n = a.nome.replace(/[\[\]:*?\/\\]/g,' ').slice(0,31) || 'Aba', k = 2;
    while(usados.has(n.toLowerCase())) n = n.slice(0,28)+' '+(k++);
    usados.add(n.toLowerCase()); XLSX.utils.book_append_sheet(wb, ws, n);
  });
  XLSX.writeFile(wb, `${FIS_TIPOS[fs.tipo].nome} ${fisHoje().replace(/\//g,'-')}.xlsx`);
}
// guias de ISS: monta a planilha com as empresas escolhidas do Fechamento fiscal (mesmas colunas, status em branco)
async function fisMontarDoFechamento(){
  const tipo = fs.tipo;
  try{ if(!fs.resumos) await fisCarregarResumos(); if(fs.resumos.fechamento) await fisCarregarTipo('fechamento', true); }catch(e){ return falha(e); }
  const D = fs.dados.fechamento, v = D && D.historico[0] && D.versoes.get(D.historico[0].id);
  if(!v) return toast('O Fechamento fiscal ainda não tem planilha. Use “Começar sem planilha”.');
  const src = v.dados.abas[fisAbaPadrao(v.dados.abas)], X = fisAnalisar(src, 'fechamento');
  // se as guias de ISS já existem, acrescenta na aba aberta (as que já estão nela aparecem marcadas e travadas)
  const alvo = fisPodeEditar() ? fisAbaObj() : null, XA = alvo ? fisAnalisar(alvo, tipo) : null;
  const ja = new Set(alvo ? alvo.linhas.filter((_,i)=>XA.valida[i]).map(l=>fisChaveEmp(alvo, XA, l)).filter(Boolean) : []);
  const jaTem = i => ja.has(fisChaveEmp(src, X, src.linhas[i]));
  const rows = src.linhas.map((_,i)=>i).filter(i=>X.valida[i]);
  const nome = i => (X.emp>=0 ? src.linhas[i][X.emp] : src.linhas[i].find(Boolean)) || '';
  const cod = i => X.emp!==0 ? (src.linhas[i][0]||'') : '';
  const html = `<label class="fld"><span>Cole os nomes ou códigos das empresas que têm ISS (um por linha) para marcar</span>
      <textarea id="fmCola" rows="4" placeholder="Ex.:&#10;135&#10;INOVA COM VALOR&#10;Tecnomad"></textarea></label>
    <div style="display:flex;gap:8px;align-items:center;margin:-4px 0 10px"><button type="button" class="btn sm" id="fmMarcar">Marcar as coladas</button><span class="fmcont" id="fmCont"></span></div>
    <input class="fmq" id="fmQ" type="search" placeholder="Pesquisar na lista" autocomplete="off">
    <div class="fml fmfech" id="fmLista">${rows.map(i=>`<label class="fmi${jaTem(i)?' ja':''}"><input type="checkbox" data-i="${i}"${jaTem(i)?' checked disabled':''}> ${cod(i) ? `<small>${esc(cod(i))}</small> ` : ''}${esc(nome(i))}${jaTem(i)?' <em>já está</em>':''}</label>`).join('')}</div>
    <div class="fmlinks"><a href="#" id="fmTodas">marcar todas</a> · <a href="#" id="fmNenhuma">desmarcar todas</a></div>`;
  const pr = alvo ? fisModal('Adicionar empresas do Fechamento', `Empresas da aba ${src.nome} do Fechamento fiscal. As marcadas entram no fim da aba ${alvo.nome} das guias de ISS, com Status, datas e observações em branco.`, html, 'Adicionar empresas')
                  : fisModal('Montar as guias de ISS', `Empresas da aba ${src.nome} do Fechamento fiscal. As colunas são as mesmas; Status, datas e observações começam em branco.`, html, 'Criar planilha de ISS');
  const box = $('fisMC'), cont = () => { $('fmCont').textContent = box.querySelectorAll('#fmLista input:checked:not(:disabled)').length+' marcada(s)'+(ja.size ? ` · ${ja.size} já estão nas guias` : ''); };
  cont();
  box.addEventListener('change', cont);
  $('fmQ').onkeydown = e => { if(e.key==='Enter') e.preventDefault(); }; // Enter na pesquisa não cria a planilha
  $('fmQ').oninput = () => { const q = norm($('fmQ').value).trim(); box.querySelectorAll('#fmLista .fmi').forEach(l=>{ l.hidden = !!q && !norm(l.textContent).includes(q); }); };
  $('fmTodas').onclick = e => { e.preventDefault(); box.querySelectorAll('#fmLista .fmi:not([hidden]) input:not(:disabled)').forEach(c=>c.checked = true); cont(); };
  $('fmNenhuma').onclick = e => { e.preventDefault(); box.querySelectorAll('#fmLista input:not(:disabled)').forEach(c=>c.checked = false); cont(); };
  $('fmMarcar').onclick = () => {
    const ls = $('fmCola').value.split(/\r?\n|;/).map(x=>norm(x).replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim()).filter(Boolean);
    const achou = new Set();
    box.querySelectorAll('#fmLista input').forEach(c=>{ if(c.disabled){ const i = +c.dataset.i, n0 = norm(nome(i)).replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim(); ls.forEach((x,j)=>{ if(x.length>=3 && n0.includes(x)) achou.add(j); }); return; }
      const i = +c.dataset.i, n = norm(nome(i)).replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
      // código ou CNPJ: igual a qualquer célula da linha (CNPJ só com os números)
      const cels = new Set(src.linhas[i].flatMap(v=>{ const t = norm(v).trim(); return t ? [t, t.replace(/\D/g,'')] : []; }).filter(Boolean));
      ls.forEach((x,j)=>{ if((/^\d[\d ]*$/.test(x) && (cels.has(x) || cels.has(x.replace(/\D/g,'')))) || (x.length>=3 && (n===x || n.includes(x)))){ c.checked = true; achou.add(j); } }); });
    cont(); const falta = ls.filter((_,j)=>!achou.has(j));
    toast(falta.length ? `Não achei: ${falta.slice(0,5).join(', ')}${falta.length>5?'…':''}` : 'Todas encontradas e marcadas');
  };
  if(!await pr) return;
  const marc = [...box.querySelectorAll('#fmLista input:checked:not(:disabled)')].map(c=>+c.dataset.i);
  if(!marc.length) return toast('Nenhuma empresa nova marcada.');
  const obs = src.cab.map((h,i)=>/^observ|^data/.test(norm(h).trim()) ? i : -1).filter(i=>i>=0);
  if(alvo){ // acrescenta na aba aberta, levando cada valor para a coluna de mesmo nome
    const limpar = new Set(X.status.concat(obs)), mapa = alvo.cab.map(h=>{ const k = src.cab.findIndex(x=>norm(x).trim()===norm(h).trim()); return k<0 || limpar.has(k) ? -1 : k; });
    const ops = marc.map(i=>({ t:'lin+', a:alvo.nome, linha:mapa.map(k=>k<0 ? '' : (src.linhas[i][k]||'')), rot:'Empresa adicionada do Fechamento · '+nome(i) }));
    fisMudar(ops, ()=>{ if(fisTemFiltro()) fisLimparFiltros(); });
    return toast(`${marc.length} empresa(s) adicionada(s) em ${alvo.nome}`);
  }
  const linhas = marc.map(i=>{ const n = src.cab.map((_,c)=>src.linhas[i][c]||''); X.status.concat(obs).forEach(c=>{ n[c] = ''; }); return n; });
  const titulo = src.titulo.length ? [ 'GUIAS DE ISS'+(fisMesDaAba(src.nome) ? ' - '+nomeMes(fisMesDaAba(src.nome)).toUpperCase() : '') ] : [];
  const dados = { abas:[{ nome:src.nome, titulo, cab:src.cab.slice(), linhas }] };
  try{
    const r = await api('fiscal', { method:'POST', body:{ tipo, arquivo:'Montada a partir do Fechamento', resumo:fisResumo(dados, tipo), dados } });
    fs.verId[tipo] = r.id; fs.aba[tipo] = null;
    await Promise.all([fisCarregarTipo(tipo), fisCarregarResumos()]);
    toast(`Guias de ISS: ${linhas.length} empresa(s)`);
  }catch(e){ falha(e); }
}
/* ---------- guias de ISS: vencimento por município ---------- */
// junta as datas de vencimento da aba: cada data com os municípios e as empresas que ainda faltam enviar
function fisGruposVenc(a, X){
  const vc = fisColVenc(a), mc = fisColMun(a); if(vc<0) return null;
  const hoje = hojeISO(), grupos = new Map();
  a.linhas.forEach((l,i)=>{ if(!X.valida[i]) return; const iso = fisData(l[vc]); if(!iso) return;
    const g = grupos.get(iso) || { iso, br:l[vc], muns:new Map(), tot:0, falta:0, emps:[] };
    const m = mc>=0 ? (l[mc]||'Sem município') : '', k = fisMunChave(m), gm = g.muns.get(k) || { nome:m, tot:0, falta:0 };
    const pend = X.cls[i]!=='ok' && X.cls[i]!=='na';
    g.tot++; gm.tot++; if(pend){ g.falta++; gm.falta++; g.emps.push(fisNomeEmp(a, X, i) || l.find(Boolean)); }
    g.muns.set(k, gm); grupos.set(iso, g); });
  const gs = [...grupos.values()].sort((p,q)=>p.iso<q.iso?-1:1);
  gs.forEach(g=>{ g.dias = Math.round((new Date(g.iso+'T12:00') - new Date(hoje+'T12:00'))/864e5);
    g.cls = !g.falta ? 'ok' : g.dias<0 ? 'atr' : g.dias===0 ? 'hoje' : g.dias<=3 ? 'pend' : 'fut';
    g.lista = [...g.muns.values()].sort((p,q)=>q.falta-p.falta || q.tot-p.tot); });
  return gs;
}
const fisNomesMun = g => g.lista.map(m=>m.nome).join(', ');
// painel em cima da tabela: um destaque grande com a situação e o calendário do mês de vencimento
function fisPainelVenc(a, X, curto){
  const gs = fisGruposVenc(a, X);
  if(!gs) return curto ? '' : `<div class="fvp vazio">${ICON.cal}<span>Os vencimentos ainda não foram preenchidos nesta aba.</span><button type="button" class="btn sm" data-venc>Preencher vencimentos</button></div>`;
  if(!gs.length) return curto ? '' : `<div class="fvp vazio">${ICON.cal}<span>Nenhuma data de vencimento nesta aba.</span><button type="button" class="btn sm" data-venc>Preencher vencimentos</button></div>`;
  const vencidos = gs.filter(g=>g.cls==='atr'), hoje = gs.filter(g=>g.cls==='hoje'), prox = gs.find(g=>g.falta && g.dias>0);
  const faltaTot = gs.reduce((t,g)=>t+g.falta, 0);
  let tom, titulo, sub;
  if(vencidos.length){ const f = vencidos.reduce((t,g)=>t+g.falta,0); tom = 'atr'; titulo = 'ISS VENCIDO';
    sub = `${f} guia(s) não enviada(s) · ${vencidos.map(g=>`${g.br.slice(0,5)} ${fisNomesMun(g)}`).join(' · ')}`
      + (hoje.length ? ` — e HOJE vence ${hoje.map(fisNomesMun).join(', ')} (faltam ${hoje.reduce((t,g)=>t+g.falta,0)})` : ''); }
  else if(hoje.length){ const f = hoje.reduce((t,g)=>t+g.falta,0); tom = 'hoje'; titulo = 'VENCE HOJE';
    sub = `${fisNomesMun(hoje[0])} · faltam ${f} guia(s)`; }
  else if(prox){ tom = prox.dias<=3 ? 'pend' : 'fut'; titulo = prox.dias===1 ? 'Vence amanhã' : `Vence em ${prox.dias} dias`;
    sub = `${prox.br} · ${fisNomesMun(prox)} · faltam ${prox.falta} guia(s)`; }
  else { tom = 'ok'; titulo = 'Tudo enviado ✓'; sub = 'Todas as guias com vencimento nesta aba já foram enviadas.'; }
  const ic = tom==='ok' ? ICON.check : tom==='fut' ? ICON.cal : ICON.alert;
  const destaque = `<div class="fvh ${tom}"><div class="fvhi">${ic}</div><div class="fvht"><b>${esc(titulo)}</b><span>${esc(sub)}</span>
      ${faltaTot && tom!=='ok' ? `<button type="button" class="btn sm" ${curto ? 'data-ir="iss"' : `data-vfiltro="${esc(JSON.stringify((vencidos.length ? vencidos : hoje.length ? hoje : prox ? [prox] : []).flatMap(g=>g.lista.map(m=>m.nome))))}"`}>Ver as empresas →</button>` : ''}</div></div>`;
  if(curto) return `<div class="fvp curto">${destaque}</div>`;
  // calendário do mês atual (se houver vencimento nele); senão, do próximo vencimento
  const mesHoje = hojeISO().slice(0,7), foco = gs.find(g=>g.iso.startsWith(mesHoje)) || prox || gs.find(g=>g.dias>=0) || gs[gs.length-1], [y,m] = foco.iso.split('-').map(Number);
  const prim = new Date(y, m-1, 1).getDay(), ult = new Date(y, m, 0).getDate(), hj = hojeISO();
  const porDia = new Map(gs.filter(g=>g.iso.startsWith(foco.iso.slice(0,7))).map(g=>[+g.iso.slice(8), g]));
  let cels = Array.from({ length:prim }, ()=>'<div class="fvk fora"></div>').join('');
  for(let d=1; d<=ult; d++){ const iso = foco.iso.slice(0,8)+String(d).padStart(2,'0'), g = porDia.get(d), dw = new Date(y, m-1, d).getDay();
    cels += g ? `<button type="button" class="fvk tem ${g.cls}${iso===hj?' hj':''}" data-vfiltro="${esc(JSON.stringify(g.lista.map(x=>x.nome)))}" title="${esc(fisNomesMun(g))}: ${g.falta ? 'faltam '+g.falta+' de '+g.tot : 'todas enviadas'}">
        <i>${d}</i><span>${esc(g.lista.slice(0,2).map(x=>x.nome).join(', '))}${g.lista.length>2 ? ' +'+(g.lista.length-2) : ''}</span><em>${g.falta ? `faltam ${g.falta}` : '✓ enviadas'}</em></button>`
      : `<div class="fvk${iso===hj?' hj':''}${dw===0||dw===6?' fds':''}"><i>${d}</i></div>`; }
  const cal = `<div class="fvcal"><div class="fvcalt">${esc(nomeMes(foco.iso.slice(0,7)))}</div>
    <div class="fvsem">${['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].map(x=>`<span>${x}</span>`).join('')}</div><div class="fvdias">${cels}</div></div>`;
  return `<div class="fvp grande ${tom}">${destaque}${cal}</div>`;
}
// aviso que abre ao entrar nas guias de ISS quando há guia vencendo hoje ou já vencida
async function fisAlertaVenc(){
  const a = fisAbaObj(); if(!a || fs.tipo!=='iss') return;
  const gs = fisGruposVenc(a, fisAnalisar(a, 'iss')); if(!gs) return;
  const urg = gs.filter(g=>g.cls==='atr' || g.cls==='hoje'); if(!urg.length) return;
  const html = `<div class="fval">${urg.map(g=>`<div class="fvali ${g.cls}"><div class="fvald"><b>${esc(g.br.slice(0,5))}</b><span>${g.cls==='hoje' ? 'vence hoje' : `venceu há ${-g.dias} dia(s)`}</span></div>
      <div class="fvalm"><b>${esc(fisNomesMun(g))}</b><span>faltam ${g.falta} de ${g.tot} guia(s)</span><small>${esc(g.emps.slice(0,8).join(' · '))}${g.emps.length>8 ? ` · +${g.emps.length-8}` : ''}</small></div></div>`).join('')}</div>`;
  const vencido = urg.some(g=>g.cls==='atr');
  const ok = await fisModal(vencido ? '⚠️ Tem ISS vencido' : '⚠️ Hoje vence ISS', `Aba ${a.nome}: guias que ainda não foram enviadas.`, html, 'Ver as empresas', 'Fechar');
  if(ok && fs.tipo==='iss'){ const mc = fisColMun(a); if(mc<0) return;
    const nomes = new Set(urg.flatMap(g=>g.lista.map(m=>fisMunChave(m.nome))));
    fs.colf = { ...fs.colf, [mc]: new Set(a.linhas.map(l=>l[mc]||'').filter(v=>nomes.has(fisMunChave(v)))) }; fisDesenharTipo(); }
}
// dias de vencimento já conhecidos (mês seguinte à competência): São Paulo confirmado na prefeitura; os outros informados pelo escritório.
// O que for salvo em "Vencimentos" vale por cima destes.
const FIS_VENC_PADRAO = { 'sao paulo':10, 'barueri':10, 'ananindeua':10, 'sao bernardo do campo':15, 'guaratingueta':13 };
const fisMapaVenc = dados => ({ ...FIS_VENC_PADRAO, ...((dados && dados.venc) || {}) });
const fisColMun = a => a.cab.findIndex(h=>/^munic/.test(norm(h).trim()));
const fisColVenc = a => a.cab.findIndex(h=>/^venc/.test(norm(h).trim()));
const fisMunChave = v => norm(v).replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim().replace(/ sp$/,'');
// data de vencimento da guia: o dia do município no mês seguinte à competência (aba)
function fisDataVenc(dia, comp, util){
  const prox = mesMais(comp, 1), [y,m] = prox.split('-').map(Number), ult = new Date(y, m, 0).getDate();
  const d = new Date(y, m-1, Math.min(dia, ult));
  if(util){ while(d.getDay()===0 || d.getDay()===6) d.setDate(d.getDate()+1); } // sábado/domingo → segunda
  return String(d.getDate()).padStart(2,'0')+'/'+String(d.getMonth()+1).padStart(2,'0')+'/'+d.getFullYear();
}
// preenche a coluna Vencimento das linhas (usado no Novo mês)
function fisPreencherVenc(dados, cab, linhas, comp){
  const mapa = fisMapaVenc(dados); if(!comp) return;
  const mc = cab.findIndex(h=>/^munic/.test(norm(h).trim())), vc = cab.findIndex(h=>/^venc/.test(norm(h).trim()));
  if(mc<0 || vc<0) return;
  linhas.forEach(l=>{ const dia = mapa[fisMunChave(l[mc])]; l[vc] = dia ? fisDataVenc(dia, comp, dados.vencUtil!==false) : ''; });
}
async function fisVencimentos(){
  const v = fisVersao(), a = fisAbaObj(); if(!v || !a) return;
  const mc = fisColMun(a);
  if(mc<0) return toast('Esta aba não tem coluna de Município. Crie uma em “Colunas e aba”.');
  const X = fisAnalisar(a, fs.tipo), cont = new Map();
  a.linhas.forEach((l,i)=>{ if(!X.valida[i]) return; const k = fisMunChave(l[mc]); if(!k) return; const g = cont.get(k) || { nome:l[mc], n:0 }; g.n++; cont.set(k, g); });
  const mapa = fisMapaVenc(v.dados), util = v.dados.vencUtil!==false;
  const lista = [...cont.entries()].sort((p,q)=>q[1].n-p[1].n || p[0].localeCompare(q[0]));
  const comp = fisMesDaAba(a.nome) || mesAtual();
  const html = `<div class="fvlista">${lista.map(([k,g])=>{ const dia = mapa[k] || FIS_VENC_PADRAO[k] || '';
      return `<label class="fvi"><span>${esc(g.nome)} <small>${g.n} empresa(s)</small></span><input type="number" min="1" max="31" data-k="${esc(k)}" value="${dia}" placeholder="dia"></label>`; }).join('') || '<div class="nodata">Nenhum município preenchido na coluna.</div>'}</div>
    <label class="chk"><input type="checkbox" id="fvUtil"${util?' checked':''}><span>Se cair em sábado ou domingo, passar para segunda<small>Feriados não são considerados: confira nos meses com feriado.</small></span></label>
    <label class="chk"><input type="checkbox" id="fvAgora" checked><span>Preencher agora a coluna Vencimento da aba ${esc(a.nome)}<small>Competência ${esc(nomeMes(comp))}: vencimento em ${esc(nomeMes(mesMais(comp,1)))}. Nos próximos meses, o “+ Novo mês” já calcula sozinho.</small></span></label>
    <small class="hint">Já vêm preenchidos: São Paulo, Barueri e Ananindeua (dia 10), Guaratinguetá (13) e São Bernardo do Campo (15). Os outros municípios: preencha o dia conforme a prefeitura (fica guardado para os próximos meses).</small>`;
  if(!await fisModal('Vencimentos do ISS', 'Dia de vencimento da guia em cada município (no mês seguinte à competência).', html, 'Salvar')) return;
  const novo = {}; $('fisMC').querySelectorAll('[data-k]').forEach(i=>{ const d = parseInt(i.value, 10); if(d>=1 && d<=31) novo[i.dataset.k] = d; });
  Object.keys(mapa).forEach(k=>{ if(!cont.has(k)) novo[k] = mapa[k]; }); // mantém municípios de outras abas
  const u = fisVal('#fvUtil'), agora = fisVal('#fvAgora');
  const ops = [{ t:'venc', mapa:novo, util:u, rot:'Vencimentos do ISS por município' }];
  let vc = fisColVenc(a);
  if(agora && vc<0){ ops.push({ t:'col+', a:a.nome, pos:mc+1, nome:'Vencimento', rot:'Coluna criada' }); vc = mc+1; }
  fisMudar(ops);
  if(!agora) return toast('Vencimentos salvos');
  const a2 = fisAbaObj(), X2 = fisAnalisar(a2, fs.tipo), mc2 = fisColMun(a2), vc2 = fisColVenc(a2);
  const cels = []; a2.linhas.forEach((l,r)=>{ if(!X2.valida[r]) return; const dia = novo[fisMunChave(l[mc2])]; if(dia) cels.push({ r, c:vc2, para:fisDataVenc(dia, comp, u) }); });
  fisSalvarVarias(a2.nome, cels);
  const sem = a2.linhas.filter((l,r)=>X2.valida[r] && !novo[fisMunChave(l[mc2])]).length;
  toast(`Vencimento preenchido em ${cels.length} empresa(s)`+(sem ? ` · ${sem} sem dia cadastrado para o município` : ''));
}
async function fisComecarZero(){
  const tipo = fs.tipo;
  if(!await confirmar('Começar sem planilha?', `Cria uma planilha de ${FIS_TIPOS[tipo].nome.toLowerCase()} vazia, com a aba ${nomeMes(mesAtual())} e as colunas ${FIS_COLS_NOVO[tipo].join(', ')}. Dá para criar e renomear colunas depois.`, 'Criar')) return;
  const dados = { abas:[{ nome:nomeMes(mesAtual()), titulo:[], cab:FIS_COLS_NOVO[tipo].slice(), linhas:[] }] };
  try{
    const r = await api('fiscal', { method:'POST', body:{ tipo, arquivo:'Criada no site', resumo:fisResumo(dados, tipo), dados } });
    fs.verId[tipo] = r.id; fs.aba[tipo] = null;
    await Promise.all([fisCarregarTipo(tipo), fisCarregarResumos()]);
  }catch(e){ falha(e); }
}

/* ---------- eventos ---------- */
$('fisTabs').onclick = e => { const b=e.target.closest('button'); if(b) location.hash = 'fiscal'+(b.dataset.t?'/'+b.dataset.t:''); };
document.querySelectorAll('#sbFis [data-fis]').forEach(a=>a.addEventListener('click', ()=>fecharLateralMobile()));
$('sbFisAbas').onclick = e => { const b=e.target.closest('[data-aba]'); if(!b) return; e.preventDefault(); fecharLateralMobile(); fisTrocarAba(+b.dataset.aba); };
function fisTrocarAba(i){ const v=fisVersao(); if(!v) return; fs.aba[fs.tipo]=v.dados.abas[i].nome; fisLimparFiltros(); fisDesenharTipo(); }
$('fisView').addEventListener('click', e=>{
  const ab = e.target.closest('[data-aba]'); if(ab) return fisTrocarAba(+ab.dataset.aba);
  const kp = e.target.closest('[data-cls]'); if(kp){ const c=kp.dataset.cls; fs.cls = fs.cls===c ? '' : c; return fisDesenharTipo(); }
  if(e.target.closest('#fisLimpar')){ fisLimparFiltros(); return fisDesenharTipo(); }
  if(e.target.closest('[data-atual]')){ e.preventDefault(); const D=fs.dados[fs.tipo]; fs.verId[fs.tipo]=D.historico[0].id; fs.aba[fs.tipo]=null; return fisDesenharTipo(); }
  if(e.target.closest('[data-novomes]')) return fisNovoMes();
  if(e.target.closest('[data-novalin]')) return fisNovaLinha();
  if(e.target.closest('[data-edaba]')) return fisEditarAba();
  if(e.target.closest('[data-log]')) return fisLog();
  if(e.target.closest('[data-desfazer]')) return fisDesfazer(false);
  if(e.target.closest('[data-refazer]')) return fisDesfazer(true);
  if(e.target.closest('[data-baixar]')) return fisBaixar();
  if(e.target.closest('[data-zero]')) return fisComecarZero();
  if(e.target.closest('[data-dofech]')) return fisMontarDoFechamento();
  if(e.target.closest('[data-venc]')) return fisVencimentos();
  const vf = e.target.closest('[data-vfiltro]'); if(vf){ const a = fisAbaObj(), mc = a && fisColMun(a); if(!a || mc<0) return;
    const nomes = new Set(JSON.parse(vf.dataset.vfiltro).map(fisMunChave)), vals = new Set(a.linhas.map(l=>l[mc]||'').filter(v=>nomes.has(fisMunChave(v))));
    fs.colf = { ...fs.colf, [mc]: vals }; return fisDesenharTipo(); }
  const olho = e.target.closest('.fisolho'); if(olho) return fisAbrirSenhas(+olho.closest('tr').dataset.r);
  const del = e.target.closest('[data-del]'); if(del) return fisRemoverLinha(+del.closest('tr').dataset.r);
  const th = e.target.closest('.fistab th[data-c]'); if(th) return fisAbrirFiltro(th);
});
let fisQT = null;
$('fisView').addEventListener('input', e=>{
  if(e.target.id!=='fisQ') return;
  clearTimeout(fisQT); fisQT = setTimeout(()=>{ fs.q = e.target.value; const pos = e.target.selectionStart; fisDesenharTipo(); const n=$('fisQ'); if(n){ n.focus(); try{ n.setSelectionRange(pos,pos); }catch(_){} } }, 220);
});
$('fisView').addEventListener('change', e=>{ const m = { fisEmp:'emp', fisResp:'resp', fisSv:'sv' }[e.target.id]; if(m){ fs[m] = e.target.value; fisDesenharTipo(); } });

async function fisEnviar(file){
  if(!fs.tipo || fs.ocupado || !file) return;
  const tipo = fs.tipo, D = fs.dados[tipo], atual = D && D.historico[0];
  if(atual && atual.editadoEm && !await confirmar('Substituir a planilha atual?', `A versão atual foi editada aqui no site (última vez em ${dataBR(atual.editadoEm)}). A planilha ${file.name} vira a atual e as próximas edições valem para ela. A versão editada continua no histórico.`, 'Importar')) return;
  fs.ocupado = true; $('fisDrop').classList.add('busy'); $('fisDropT').textContent = 'Lendo '+file.name+'…';
  try{
    if(file.size > 40*1024*1024) throw new Error('Arquivo grande demais (máx. 40 MB).');
    await carregarXLSX();
    const wb = XLSX.read(await file.arrayBuffer(), { type:'array', cellNF:true });
    const dados = fisLerPlanilha(wb);
    const corpoJson = JSON.stringify(dados);
    if(corpoJson.length > 4e6) throw new Error('A planilha tem conteúdo demais para enviar de uma vez (máx. ~4 MB de texto). Apague abas antigas ou que não precisam aparecer e tente de novo.');
    $('fisDropT').textContent = 'Salvando…';
    const r = await api('fiscal', { method:'POST', body:{ tipo, arquivo:file.name, resumo:fisResumo(dados, tipo), dados } });
    fs.verId[tipo] = r.id; fs.aba[tipo] = null;
    if(fs.dados[tipo]) fs.dados[tipo].versoes.set(r.id, { ...r, dados });
    toast(`${FIS_TIPOS[tipo].nome}: ${dados.abas.length} aba(s) atualizada(s)`);
    await Promise.all([fisCarregarTipo(tipo), fisCarregarResumos()]);
  }catch(e){ if(!e.silent) toast('Não consegui ler essa planilha. '+e.message); console.error(e); }
  fs.ocupado = false; $('fisDrop').classList.remove('busy'); $('fisDropT').textContent = 'Importar planilha';
}
async function fisApagar(h){
  const D = fs.dados[fs.tipo];
  if(!await confirmar('Apagar esta versão?', `${h.arquivo||'Planilha'} enviada em ${dataBR(h.enviadoEm)} sai do histórico.`+(D.historico[0]?.id===h.id?' A versão anterior volta a ser a atual.':''))) return;
  try{
    await api('fiscal?id='+h.id, { method:'DELETE' }); D.versoes.delete(h.id);
    if(fs.verId[fs.tipo]===h.id) fs.verId[fs.tipo]=null;
    toast('Versão apagada'); await Promise.all([fisCarregarTipo(fs.tipo), fisCarregarResumos()]);
  }catch(e){ falha(e); }
}
$('fisDrop').onclick = () => $('fisFile').click();
$('fisFile').onchange = e => { const f=e.target.files[0]; e.target.value=''; fisEnviar(f); };
const fisPodeSoltar = () => false; // importação desligada (planilhas fixas no site)
['dragover','dragenter'].forEach(ev=>document.addEventListener(ev, ()=>{ if(fisPodeSoltar()) $('fisDrop').classList.add('over'); }));
['dragleave','drop'].forEach(ev=>document.addEventListener(ev, ()=>$('fisDrop').classList.remove('over')));
document.addEventListener('drop', e=>{ const f=e.dataTransfer && e.dataTransfer.files[0]; if(f && fisPodeSoltar()) fisEnviar(f); });
