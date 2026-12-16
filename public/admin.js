/* Página do consultor: login, empresas, envio de planilha, histórico e link do cliente. */
REPORT_EL = $('report');
const CORES = ['#902884','#566BAF','#3A2459','#2E9E5B','#D9661F','#B5487A','#0F7C86','#7A6500'];
const st = { empresas:[], emp:null, rels:[], relId:null, model:null, mode:'mensal', m:null, rendered:null, cache:new Map(), seq:0 };

/* ---------- API ---------- */
async function api(path, { method='GET', body } = {}){
  let r;
  try{
    r = await fetch('/api/'+path, { method, credentials:'same-origin',
      headers: body ? {'Content-Type':'application/json'} : {}, body: body ? JSON.stringify(body) : undefined });
  }catch(e){ throw new Error('Sem conexão com o servidor. Confira sua internet.'); }
  let data = null; try{ data = await r.json(); }catch(e){}
  if(r.status===401 && path!=='login'){ mostrarLogin(); const e=new Error('login'); e.silent=true; throw e; }
  if(!r.ok) throw new Error((data && data.erro) || ('Erro '+r.status));
  return data;
}
const falha = e => { if(!e.silent){ console.error(e); toast(e.message); } };

/* ---------- utilidades ---------- */
const iniciais = n => String(n||'?').trim().split(/\s+/).filter(w=>w.length>2||/^[A-Z]/.test(w)).slice(0,2).map(w=>w[0]).join('').toUpperCase() || String(n||'?')[0].toUpperCase();
const corDe = e => CORES.includes(e && e.cor) ? e.cor : CORES[0];
// avatar da empresa: a logo, se tiver; senão as iniciais na cor do card
const avHTML = (e, cls='av', tag='div') => e && e.logo ? `<${tag} class="${cls} logo"><img src="${esc(e.logo)}" alt=""></${tag}>` : `<${tag} class="${cls}" style="--c:${corDe(e)}">${esc(iniciais(e && e.nome))}</${tag}>`;
function porAv(el, e){ el.classList.toggle('logo', !!(e && e.logo)); el.style.setProperty('--c', corDe(e)); el.innerHTML = e && e.logo ? `<img src="${esc(e.logo)}" alt="">` : esc(iniciais(e && e.nome)); }
function setStatus(t, s){ const el=$('status'); if(t==null){ el.hidden=true; return; } el.hidden=false; el.innerHTML=''; const b=document.createElement('b'); b.textContent=t; el.append(b, document.createTextNode(s||'')); }
function showErr(msg){ $('err').textContent=msg||''; $('err').hidden=!msg; }
function show(v){
  $('vLogin').hidden=v!=='login'; $('v-home').hidden=v!=='home'; $('v-emp').hidden=v!=='emp';
  $('v-setor').hidden=v!=='setor'; $('v-fiscal').hidden=v!=='fiscal'; if(v) setStatus(null);
  // setor atual: muda a barra lateral e o nome no topo
  const fis = v==='fiscal', logado = v && v!=='login';
  document.body.classList.toggle('has-side', !!logado && v!=='setor');
  document.body.classList.toggle('setor-fiscal', fis);
  $('sbFis').hidden=!fis; $('sbFin').hidden=fis; $('sbBuscaBox').hidden=fis;
  [...$('sbSetor').children].forEach(b=>b.classList.toggle('on', b.dataset.s===(fis?'fiscal':'financeiro')));
  $('appNome').textContent = fis ? 'Fiscal' : v==='setor' ? 'Painel do consultor' : 'Evolução Financeira';
  if(v==='home') document.title='Financeiro · Painel do consultor';
}
function confirmar(title, text, ok='Excluir'){
  return new Promise(res=>{
    $('cT').textContent=title; $('cS').textContent=text; $('cYes').textContent=ok; $('mConf').hidden=false;
    const done=v=>{ $('mConf').hidden=true; $('cYes').onclick=$('cNo').onclick=null; res(v); };
    $('cYes').onclick=()=>done(true); $('cNo').onclick=()=>done(false);
  });
}

/* ---------- login ---------- */
function mostrarLogin(){ $('bSair').hidden=true; document.body.classList.remove('has-side'); show('login'); setTimeout(()=>$('iSenha').focus(),50); }
$('vLogin').onsubmit = async ev => {
  ev.preventDefault(); $('loginMsg').textContent=''; $('bEntrar').disabled=true;
  try{ await api('login',{method:'POST', body:{senha:$('iSenha').value}}); $('iSenha').value=''; iniciar(); }
  catch(e){ $('loginMsg').textContent=e.message; }
  $('bEntrar').disabled=false;
};
$('bSair').onclick = async () => { try{ await api('login',{method:'DELETE'}); }catch(e){} location.hash=''; mostrarLogin(); };

(async function(){
  if(!libsOk()) showErr('Não consegui carregar a biblioteca de gráficos. Recarregue a página.');
  try{ const r=await api('login'); if(r.admin) iniciar(); else mostrarLogin(); }
  catch(e){ setStatus('Não consegui conectar', ' '+e.message); }
})();
let iniciado=false;
function iniciar(){
  $('bSair').hidden=false;
  if(!st.empresas.length) carregarEmpresas();
  if(!iniciado){ window.addEventListener('hashchange', rotear); iniciado=true; }
  rotear();
}
function rotear(){
  const h=location.hash.slice(1); fecharLateralMobile(); fecharConferencia();
  if(/^e-[a-z0-9]+$/.test(h)) return abrirEmpresa(h.slice(2));
  fecharEmpresa();
  if(h==='fiscal' || h.startsWith('fiscal/')){ show('fiscal'); return abrirFiscal(h.slice(7)); }
  if(h!=='financeiro'){ show('setor'); document.title='Inova com Valor · Painel do consultor'; return; }
  show('home'); carregarEmpresas(); carregarAgenda();
}

/* ---------- lista de empresas ---------- */
async function carregarEmpresas(){
  if(!st.empresas.length) $('cards').innerHTML='<div class="nodata">Carregando empresas…</div>';
  try{ st.empresas = await api('empresas'); desenharCards(); desenharLateral(); }
  catch(e){ falha(e); if(!e.silent) $('cards').innerHTML='<div class="nodata">Não consegui carregar as empresas. Recarregue a página.</div>'; }
}
function desenharCards(){
  desenharVisao();
  const box=$('cards'); box.innerHTML='';
  for(const e of st.empresas){
    const u=e.ultimo, cor=corDe(e);
    const el=document.createElement('a'); el.className='ecard'; el.href='#e-'+e.id; el.style.setProperty('--c',cor);
    el.innerHTML = `<div class="t">${avHTML(e)}<div style="min-width:0"><h2>${esc(e.nome)}${e.temSenha?'':'<span class="warn">sem senha</span>'}</h2><div class="meta">${esc([e.cnpj,e.contato].filter(Boolean).join(' · ')||'—')}</div></div></div>`
      + (u && typeof u.rb==='number'
        ? `<div class="mk"><div><span>Receita · ${MESES[(u.mes||1)-1]}</span><b>${curto(u.rb)}</b></div><div><span>Resultado · ${MESES[(u.mes||1)-1]}</span><b class="${u.rl<0?'neg':''}">${curto(u.rl)}</b></div></div>`
        : `<div class="nodata">Nenhuma planilha enviada ainda</div>`)
      + `<div class="ft"><span>${u?'Atualizado em '+diaBR(u.enviadoEm):'Cadastrada em '+diaBR(e.criadoEm)}</span><span class="go">Abrir →</span></div>`;
    box.append(el);
  }
  const add=document.createElement('button'); add.className='addcard'; add.innerHTML='<div><i>+</i>Cadastrar empresa</div>'; add.onclick=()=>abrirForm(null);
  box.append(add);
}

/* ---------- formulário de empresa ---------- */
let editId=null, corSel=CORES[0], logoSel; // logoSel: undefined = não mexeu, null = remover, data URL = nova
function logoPrev(logo, emp){ porAv($('iLogoPrev'), { nome: $('iNome').value || (emp && emp.nome) || '?', cor: corSel, logo }); $('bLogoDel').hidden = !logo; }
// reduz a imagem no navegador (máx. 256 px) antes de salvar
async function reduzirLogo(file){
  if(!/^image\//.test(file.type)) throw new Error('Escolha um arquivo de imagem (PNG, JPG, SVG ou WebP).');
  if(file.size > 15*1024*1024) throw new Error('Imagem grande demais (máx. 15 MB).');
  const url = URL.createObjectURL(file);
  try{
    const img = await new Promise((ok, erro)=>{ const i = new Image(); i.onload = ()=>ok(i); i.onerror = ()=>erro(new Error('Não consegui abrir essa imagem.')); i.src = url; });
    const w0 = img.naturalWidth || 256, h0 = img.naturalHeight || 256, k = Math.min(1, 256/Math.max(w0, h0));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w0*k)); c.height = Math.max(1, Math.round(h0*k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    let d = c.toDataURL('image/png'); if(d.length > 300000) d = c.toDataURL('image/webp', .9); if(d.length > 300000) d = c.toDataURL('image/jpeg', .85);
    return d;
  } finally { URL.revokeObjectURL(url); }
}
function abrirForm(emp){
  editId = emp? emp.id : null;
  $('mEmpT').textContent = emp? 'Editar empresa' : 'Nova empresa';
  $('iNome').value=emp?.nome||''; $('iCnpj').value=emp?.cnpj||''; $('iCont').value=emp?.contato||'';
  $('iSenhaCli').value=''; $('iPos').checked = emp ? emp.posicao!==false : true; $('iContas').checked = !!(emp && emp.contas); $('iContratos').checked = !!(emp && emp.contratos); $('iRepasses').checked = !!(emp && emp.repasses); $('iExtratos').checked = !!(emp && emp.extratos);
  const precisa = !emp || !emp.temSenha;
  $('lSenha').textContent = precisa ? 'Senha do cliente *' : 'Nova senha do cliente';
  $('iSenhaCli').placeholder = precisa ? 'mín. 4 caracteres' : 'deixe em branco para manter a atual';
  $('iSenhaCli').required = precisa;
  $('hSenha').textContent = precisa
    ? 'É a senha que o cliente digita para abrir o painel. Anote antes de salvar: por segurança ela não fica visível depois.'
    : `Senha definida em ${diaBR(emp.senhaEm)}. Preencha só se quiser trocar (quem estiver logado com a antiga sai na hora).`;
  corSel = emp ? corDe(emp) : CORES[st.empresas.length % CORES.length];
  $('iCor').innerHTML = CORES.map(c=>`<button type="button" data-c="${c}" style="background:${c}" class="${c===corSel?'on':''}" aria-label="cor"></button>`).join('');
  logoSel = undefined; logoPrev(emp ? emp.logo : null, emp);
  $('bDelEmp').hidden=!emp; $('mEmp').hidden=false; setTimeout(()=>$('iNome').focus(),50);
}
$('iCor').onclick = e => { const b=e.target.closest('button'); if(!b) return; corSel=b.dataset.c; [...$('iCor').children].forEach(x=>x.classList.toggle('on',x===b)); if(!$('iLogoPrev').classList.contains('logo')) porAv($('iLogoPrev'), { nome:$('iNome').value, cor:corSel }); };
$('bLogo').onclick = () => $('iLogo').click();
$('iLogo').onchange = async e => { const f = e.target.files[0]; e.target.value=''; if(!f) return;
  try{ logoSel = await reduzirLogo(f); logoPrev(logoSel); }catch(err){ toast(err.message); } };
$('bLogoDel').onclick = () => { logoSel = null; logoPrev(null); };
$('iCnpj').oninput = e => { const d=e.target.value.replace(/\D/g,'').slice(0,14); e.target.value = d.length>12? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{0,2}).*/,'$1.$2.$3/$4-$5') : d; };
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$('mEmp').hidden=true);
document.addEventListener('keydown', e=>{ if(e.key==='Escape') $('mEmp').hidden=true; });
$('bNova').onclick = () => abrirForm(null);
$('bGerar').onclick = () => { const A='abcdefghjkmnpqrstuvwxyz23456789'; const b=new Uint8Array(8); crypto.getRandomValues(b); $('iSenhaCli').value=Array.from(b,x=>A[x%A.length]).join(''); $('iSenhaCli').select(); };
const senhasNovas = new Map(); // senha recém-definida, só nesta aba, para copiar junto com o link
$('fEmp').onsubmit = async ev => {
  ev.preventDefault();
  const body={ nome:$('iNome').value.trim(), cnpj:$('iCnpj').value.trim(), contato:$('iCont').value.trim(), cor:corSel,
    posicao:$('iPos').checked, contas:$('iContas').checked, contratos:$('iContratos').checked, repasses:$('iRepasses').checked, extratos:$('iExtratos').checked, senha:$('iSenhaCli').value.trim() };
  if(logoSel !== undefined) body.logo = logoSel;
  if(!body.nome) return;
  if(body.senha && body.senha.length<4) return toast('A senha precisa ter pelo menos 4 caracteres.');
  $('bSave').disabled=true;
  try{
    if(editId){
      st.emp = await api('empresas?id='+editId,{method:'PUT', body});
      { const k = st.empresas.findIndex(x=>x.id===editId); if(k>=0) st.empresas[k] = st.emp; desenharLateral(); }
      if(body.senha) senhasNovas.set(editId, body.senha);
      st.rendered=null; cabecalho(); await carregarContas(); await carregarContratos(); await carregarRepasses(); await carregarExtratos(); escolherVersao(); toast(body.senha?'Empresa atualizada. Senha nova ativa.':'Empresa atualizada');
    } else {
      const e = await api('empresas',{method:'POST', body}); if(body.senha) senhasNovas.set(e.id, body.senha);
      location.hash='e-'+e.id; toast('Empresa cadastrada. Agora arraste a planilha.');
    }
    $('mEmp').hidden=true;
  }catch(e){ falha(e); }
  $('bSave').disabled=false;
};
$('bDelEmp').onclick = async () => {
  const emp = st.emp && st.emp.id===editId ? st.emp : st.empresas.find(x=>x.id===editId);
  if(!emp) return;
  $('mEmp').hidden=true;
  if(!await confirmar('Excluir '+emp.nome+'?','A empresa, todas as planilhas enviadas e o link do cliente deixam de existir. Não dá para desfazer.')) return;
  try{ await api('empresas?id='+emp.id,{method:'DELETE'}); location.hash='financeiro'; toast('Empresa excluída'); }catch(e){ falha(e); }
};

/* ---------- página da empresa ---------- */
function fecharEmpresa(){
  st.seq++; Object.assign(st,{emp:null, rels:[], relId:null, model:null, rendered:null, contas:[], contratos:[], rep:null, calMes:mesAtual()});
  limparGraficos(); REPORT_EL.innerHTML=''; $('shareBox').hidden=true; showErr('');
  desenharLateral();
}
async function abrirEmpresa(id){
  if(st.emp && st.emp.id===id) return;
  fecharEmpresa(); ferramenta(null); const seq=st.seq; show('emp');
  $('eNome').textContent='Carregando…'; $('eMeta').textContent=''; $('eAv').textContent=''; $('tbar').hidden=true;
  setEmpty('Carregando painel…',''); $('histList').innerHTML='<li class="none">Carregando…</li>';
  try{
    const emp = await api('empresas?id='+id); if(seq!==st.seq) return;
    st.emp=emp; cabecalho();
    await Promise.all([carregarContas(), carregarContratos(), carregarRepasses(), carregarHistorico(), carregarExtratos()]);
    if(seq===st.seq) desenharExtras();
    (window.requestIdleCallback || setTimeout)(()=>carregarXLSX().catch(()=>{}));
  }catch(e){
    if(seq!==st.seq || e.silent) return;
    $('eNome').textContent='Empresa não encontrada'; setEmpty('Não consegui abrir esta empresa', e.message); $('histList').innerHTML='';
  }
}
function cabecalho(){
  const e=st.emp; EMP_NOME=e.nome||'';
  $('eNome').textContent=e.nome; porAv($('eAv'), e);
  $('eMeta').textContent=[e.cnpj, e.contato, e.ultimo?'atualizado em '+dataBR(e.ultimo.enviadoEm):null].filter(Boolean).join(' · ');
  if(!e.temSenha){ const w=document.createElement('span'); w.className='warn'; w.textContent='sem senha: o cliente não consegue abrir'; $('eMeta').append(' ', w); }
  REPORT_OPTS.posicao = e.posicao!==false;
  REPORT_OPTS.extra = (e.contas ? 1 : 0) + (e.contratos ? 1 : 0) + (e.repasses ? 1 : 0);
  $('contasBox').hidden = !e.contas;
  $('contratosBox').hidden = !e.contratos;
  $('repBox').hidden = !e.repasses;
  $('extBox').hidden = !e.extratos;
  desenharLateral();
  document.title=e.nome+' · Evolução Financeira';
  if(!$('shareBox').hidden) preencherShare();
}
async function carregarHistorico(){
  const seq=st.seq;
  try{ const rels=await api('relatorios?empresa='+st.emp.id); if(seq!==st.seq) return; st.rels=rels; }
  catch(e){ if(!e.silent) $('histList').innerHTML='<li class="none">Não consegui carregar o histórico.</li>'; return falha(e); }
  desenharHistorico(); escolherVersao();
}
function desenharHistorico(){
  const ul=$('histList'); ul.innerHTML='';
  if(!st.rels.length) ul.innerHTML='<li class="none">Nenhum envio ainda. A primeira planilha aparece aqui.</li>';
  st.rels.forEach((r,i)=>{
    const li=document.createElement('li'); li.className=r.id===st.relId?'on':'';
    li.innerHTML=`<div class="n"><b></b><small>${esc(dataBR(r.enviadoEm))} · até ${MESES[(r.ultimo||1)-1]}/${esc(r.ano)}</small></div>${i===0?'<span class="tag">atual</span>':''}<button class="x" title="Apagar envio">×</button>`;
    li.querySelector('b').textContent=r.arquivo||'planilha';
    li.onclick=ev=>{ if(ev.target.closest('.x')) return; st.relId=r.id; desenharHistorico(); escolherVersao(); };
    li.querySelector('.x').onclick=()=>apagarEnvio(r);
    ul.append(li);
  });
}
async function escolherVersao(){
  if(!st.rels.length){
    $('tbar').hidden=true; limparGraficos(); REPORT_EL.innerHTML=''; st.rendered=null; st.model=null;
    setEmpty('Nenhuma planilha ainda','Envie a planilha de conciliação em "Planilha e histórico", na barra lateral, para montar o painel.');
    return desenharExtras();
  }
  if(!st.relId || !st.rels.some(r=>r.id===st.relId)) st.relId=st.rels[0].id;
  desenharHistorico();
  const id=st.relId; if(st.rendered===id+'|'+EMP_NOME) return;
  const seq=st.seq;
  try{
    let rel=st.cache.get(id);
    if(!rel){ if(!st.model) setEmpty('Carregando painel…',''); rel=await api('relatorios?id='+id); st.cache.set(id,rel); }
    if(seq!==st.seq || st.relId!==id) return;
    const prevAno=st.model?.ano;
    st.model=hydrateModel(rel.modelo); const m=st.model;
    if(st.m==null || st.m>m.ultimo || prevAno!==m.ano) st.m=Math.min(m.sel||m.ultimo, m.ultimo)||m.ultimo;
    $('month').innerHTML=range(1,m.ultimo).map(i=>`<option value="${i}">${MESES[i-1]}/${m.ano}</option>`).join(''); $('month').value=st.m;
    $('fileinfo').textContent=(rel.arquivo||'')+' · enviada em '+dataBR(rel.enviadoEm); $('fileinfo').title=$('fileinfo').textContent;
    setEmpty(null); $('tbar').hidden=false; st.rendered=id+'|'+EMP_NOME; redesenhar();
  }catch(e){ if(!e.silent){ setEmpty('Não consegui abrir esta versão', e.message); $('tbar').hidden=true; } }
}
function redesenhar(){ if(st.model) render(st.model, st.mode, st.m); desenharExtras(); }
$('mode').onclick = e => { const b=e.target.closest('button'); if(!b) return; st.mode=b.dataset.m; [...$('mode').children].forEach(x=>x.classList.toggle('on',x===b)); redesenhar(); };
$('month').onchange = e => { st.m=+e.target.value; redesenhar(); };
$('bPdf').onclick = () => window.print();

async function apagarEnvio(r){
  if(!await confirmar('Apagar este envio?', `${r.arquivo||'Planilha'} enviada em ${dataBR(r.enviadoEm)} sai do histórico.`+(st.rels[0]?.id===r.id?' O envio anterior volta a ser a versão atual do cliente.':''))) return;
  try{
    await api('relatorios?id='+r.id,{method:'DELETE'}); st.cache.delete(r.id);
    if(st.relId===r.id){ st.relId=null; st.rendered=null; }
    toast('Envio apagado'); await carregarHistorico();
    st.emp = await api('empresas?id='+st.emp.id); cabecalho();
  }catch(e){ falha(e); }
}

/* ---------- link do cliente ---------- */
const linkCliente = () => location.origin+'/c/'+st.emp.token;
function mensagemCliente(){
  const s = senhasNovas.get(st.emp.id);
  return `Painel financeiro da ${st.emp.nome}:\n${linkCliente()}`+(s?`\nSenha: ${s}`:'');
}
function preencherShare(){
  $('shareInput').value=linkCliente();
  const s=senhasNovas.get(st.emp.id);
  $('shareSenha').textContent = !st.emp.temSenha ? '⚠ Defina uma senha em Editar: sem ela o cliente não consegue abrir.'
    : s ? `Senha atual: ${s} (vai junto ao copiar).` : 'Mande também a senha que você definiu para este cliente.';
}
async function copiar(txt){ try{ await navigator.clipboard.writeText(txt); toast('Copiado'); }catch(e){ $('shareInput').select(); toast('Selecione e copie o link'); } }
$('bShare').onclick = () => { if(!st.emp) return; preencherShare(); $('shareBox').hidden=false; copiar(mensagemCliente()); };
$('bCopy2').onclick = () => copiar(mensagemCliente());
$('bEdit').onclick = () => st.emp && abrirForm(st.emp);
$('bNovoLink').onclick = async ev => {
  ev.preventDefault();
  if(!await confirmar('Gerar um link novo?','O link atual para de funcionar na hora. Você vai precisar mandar o novo para o cliente.','Gerar link novo')) return;
  try{ st.emp=await api('empresas?id='+st.emp.id,{method:'PUT', body:{novoLink:true}}); cabecalho(); preencherShare(); copiar(mensagemCliente()); }catch(e){ falha(e); }
};

/* ---------- envio de planilha ---------- */
let ocupado=false;
async function enviarPlanilha(file){
  if(!st.emp || ocupado) return;
  if(!libsOk()) return showErr('As bibliotecas não carregaram. Recarregue a página.');
  showErr(''); ocupado=true; $('drop').classList.add('busy'); $('dropT').textContent='Lendo '+file.name+'…';
  try{
    if(file.size>40*1024*1024) throw new Error('Arquivo grande demais (máx. 40 MB).');
    await carregarXLSX();
    const wb=XLSX.read(await file.arrayBuffer(), {type:'array'});
    const modelo=serializeModel(buildModel(wb));
    $('dropT').textContent='Salvando…';
    const rel=await api('relatorios',{method:'POST', body:{empresaId:st.emp.id, arquivo:file.name, modelo}});
    st.cache.set(rel.id, {...rel, modelo});
    st.relId=rel.id; st.m=null; st.rendered=null;
    await carregarHistorico();
    st.emp=await api('empresas?id='+st.emp.id); cabecalho();
    toast('Painel atualizado: '+MESES[rel.ultimo-1]+'/'+rel.ano);
    // empresa que usa extratos: a mesma planilha também traz as regras, o de-para e o histórico dos lançamentos
    if(st.emp.extratos && wb.SheetNames.some(n=>norm(n)==='regras') && typeof extImportarPlanilha==='function'){
      ocupado=false; $('drop').classList.remove('busy'); $('dropT').textContent='Arraste a planilha nova aqui';
      extFila = extFila.then(()=>extImportarPlanilha(file)); return; }
  }catch(e){ if(!e.silent) showErr('Não consegui montar o painel com essa planilha.\n'+e.message); }
  ocupado=false; $('drop').classList.remove('busy'); $('dropT').textContent='Arraste a planilha nova aqui';
}
$('drop').onclick = () => $('file').click();
$('file').onchange = e => { if(e.target.files[0]) enviarPlanilha(e.target.files[0]); e.target.value=''; };
const podeSoltar = () => !$('v-emp').hidden && st.emp;
['dragover','dragenter'].forEach(ev=>document.addEventListener(ev,e=>{ e.preventDefault(); if(podeSoltar()) $('drop').classList.add('over'); }));
['dragleave','drop'].forEach(ev=>document.addEventListener(ev,e=>{ e.preventDefault(); if(ev==='drop'||!e.relatedTarget) $('drop').classList.remove('over'); }));
document.addEventListener('drop', e=>{ const f=e.dataTransfer && e.dataTransfer.files[0]; if(f && podeSoltar()) enviarPlanilha(f); });


/* ---------- contas a pagar ---------- */
const brl2 = v => v.toLocaleString('pt-BR',{minimumFractionDigits:2, maximumFractionDigits:2});
function lerValor(t){
  let x = String(t||'').replace(/R\$|\s/g,'');
  if(!x) return NaN;
  if(x.includes(',')) x = x.replace(/\./g,'').replace(',','.');
  else if(/^\d{1,3}(\.\d{3})+$/.test(x)) x = x.replace(/\./g,'');
  const n = Number(x); return isFinite(n) ? Math.round(n*100)/100 : NaN;
}
function lerData(t){
  t = String(t||'').trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/); if(m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
  if(m){ const a = m[3].length===2 ? '20'+m[3] : m[3]; return `${a}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`; }
  if(/^\d{5}$/.test(t)){ const d=new Date(Date.UTC(1899,11,30)+(+t)*864e5); return d.toISOString().slice(0,10); } // número de série do Excel
  return '';
}
async function carregarContas(){
  st.contas = []; fecharNovaConta();
  if(!st.emp || !st.emp.contas){ desenharContas(); return; }
  try{ st.contas = await api('contas?todas=1&empresa='+st.emp.id); }catch(e){ falha(e); }
  st.cMes = mesAtual(); desenharContas();
}
function ordenarContas(){ st.contas.sort((a,b)=>a.vencimento.localeCompare(b.vencimento)||a.recebedor.localeCompare(b.recebedor,'pt-BR')); }
function resumoContas(){
  const hoje=hojeISO(), futuras=st.contas.filter(c=>c.vencimento>=hoje);
  $('cbResumo').textContent = st.contas.length ? `${futuras.length} a vencer · ${curto(futuras.reduce((t,c)=>t+c.valor,0))}` : 'nenhuma conta cadastrada';
}
/* ---------- contas a pagar em formato de planilha: uma aba por mês + conferência com o mês anterior ---------- */
const nomeMesC = m => `${MESES[+m.slice(5)-1]}/${m.slice(2,4)}`;
const chaveNome = n => norm(String(n||'').replace(/\d+[º°ª]?/g,' ')).replace(/[^a-z ]/g,' ').replace(/\s+/g,' ').trim();
// para cada conta do mês anterior, acha a "mesma" conta neste mês (mesmo nome; ou mesma 1ª palavra e valor parecido)
function conferirMes(ant, atu){
  const livres = atu.slice(), res = [];
  const tenta = (a, ok) => { const i = livres.findIndex(ok); if(i<0) return null; return livres.splice(i,1)[0]; };
  for(const a of ant){ const ka = chaveNome(a.recebedor), p1 = ka.split(' ')[0];
    let m = tenta(a, c=>chaveNome(c.recebedor)===ka);
    if(!m && p1.length>=3) m = tenta(a, c=>{ const kc=chaveNome(c.recebedor); return (kc.split(' ')[0]===p1 || kc.includes(ka) || ka.includes(kc)) && Math.abs(c.valor-a.valor) <= Math.max(a.valor,c.valor)*0.5; });
    res.push({ a, m }); }
  return res;
}
const ignoradosConf = () => { try{ return JSON.parse(localStorage.getItem('confIgn:'+st.emp.id) || '{}'); }catch(e){ return {}; } };
function ignorarConf(id){ try{ const o = ignoradosConf(); o[id] = 1; localStorage.setItem('confIgn:'+st.emp.id, JSON.stringify(o)); }catch(e){} }
function desenharConferencia(){
  const corpo = $('cConfCorpo'); if(!corpo) return;
  const mes = st.cMes || mesAtual(), ant = mesMais(mes, -1);
  const doAnt = st.contas.filter(c=>c.vencimento.startsWith(ant)), doMes = st.contas.filter(c=>c.vencimento.startsWith(mes));
  $('cConfT').textContent = `Conferência com ${nomeMesC(ant)}`;
  st.cFalta = [];
  if(!doAnt.length){ $('cConfRes').textContent = ''; corpo.innerHTML = `<div class="cvazio">Nenhuma conta em ${nomeMesC(ant)} para comparar.</div>`; return; }
  const ign = ignoradosConf(), conf = conferirMes(doAnt, doMes);
  const semana = d => Math.min(4, Math.floor((+d.slice(8)-1)/7)+1);
  const hoje = hojeISO(), semAtual = mes===hoje.slice(0,7) ? semana(hoje) : null;
  const falta = conf.filter(x=>!x.m && !ign[x.a.id]), achou = conf.filter(x=>x.m), ignor = conf.filter(x=>!x.m && ign[x.a.id]);
  st.cFalta = falta.map(x=>x.a);
  $('cConfRes').innerHTML = `${achou.length} de ${conf.length} contas de ${nomeMesC(ant)} já estão em ${nomeMesC(mes)}`
    + (falta.length ? ` · <b class="cfalta">${falta.length} para revisar</b>` : ' · <b class="cok">nada faltando</b>');
  let h = '';
  if(!falta.length) h += `<div class="cfeito">✓ Tudo conferido. Nenhuma conta de ${nomeMesC(ant)} ficou para trás.</div>`;
  for(let w=1; w<=4; w++){
    const g = falta.filter(x=>semana(x.a.vencimento)===w); if(!g.length) continue;
    const ini = (w-1)*7+1, fim = w===4 ? 'fim' : w*7;
    h += `<div class="csem${w===semAtual?' agora':''}"><div class="csemh">Dias ${ini} a ${fim}${w===semAtual?' · esta semana':''}</div>`;
    for(const {a} of g) h += `<div class="citem"><div><b>${esc(a.recebedor)}</b><span>${dataBRc(a.vencimento)} · ${brl(a.valor)}</span></div>`
      + `<span class="cacts"><button class="btn sm primary" data-inc="${a.id}" type="button">Incluir</button><button class="lnk" data-ign="${a.id}" type="button" title="Não se repete neste mês">ignorar</button></span></div>`;
    h += `</div>`;
  }
  if(achou.length || ignor.length){
    h += `<details class="cachou"><summary>${achou.length} já encontrada(s)${ignor.length ? ` · ${ignor.length} ignorada(s)` : ''}</summary>`;
    for(const {a, m} of achou) h += `<div class="citem ok"><div><b>${esc(a.recebedor)}</b><span>${dataBRc(a.vencimento)} · ${brl(a.valor)}</span></div><em title="${esc(m.recebedor)} · ${dataBRc(m.vencimento)} · ${brl(m.valor)}">✓ ${dataBRc(m.vencimento)}</em></div>`;
    for(const {a} of ignor) h += `<div class="citem ign"><div><b>${esc(a.recebedor)}</b><span>${dataBRc(a.vencimento)} · ${brl(a.valor)}</span></div><button class="lnk" data-des="${a.id}" type="button">desfazer</button></div>`;
    h += `</details>`;
  }
  const aberto = corpo.querySelector('details.cachou[open]');
  corpo.innerHTML = h;
  if(aberto){ const d = corpo.querySelector('details.cachou'); if(d) d.open = true; }
  corpo.querySelectorAll('[data-ign]').forEach(b=>b.onclick=()=>{ ignorarConf(b.dataset.ign); desenharConferencia(); desenharKpisContas(); });
  corpo.querySelectorAll('[data-des]').forEach(b=>b.onclick=()=>{ try{ const o = ignoradosConf(); delete o[b.dataset.des]; localStorage.setItem('confIgn:'+st.emp.id, JSON.stringify(o)); }catch(e){} desenharConferencia(); desenharKpisContas(); });
  corpo.querySelectorAll('[data-inc]').forEach(b=>b.onclick=async()=>{
    const a = st.contas.find(c=>c.id===b.dataset.inc); if(!a) return; b.disabled = true;
    const item = { recebedor:a.recebedor, valor:a.valor, vencimento:somaMes(a.vencimento, 1) };
    try{ const r = await api('contas',{method:'POST', body:{empresaId:st.emp.id, itens:[item]}}); st.contas.push(...r); desenharContas(); desenharCalendario(); toast(`${a.recebedor} incluída em ${dataBRc(item.vencimento)} (confira o valor)`); }
    catch(e){ b.disabled = false; falha(e); } });
}
// gaveta da conferência (abre pela direita)
function abrirConferencia(){ document.body.classList.add('conf-open'); $('cConf').setAttribute('aria-hidden','false'); setTimeout(()=>$('cConfX').focus({preventScroll:true}), 50); }
function fecharConferencia(){ document.body.classList.remove('conf-open'); $('cConf').setAttribute('aria-hidden','true'); }
document.body.append($('cConf'), $('cConfVeu'));   // fora das caixas com efeito de vidro, para ficar presa à tela
$('cConfX').onclick = fecharConferencia; $('cConfVeu').onclick = fecharConferencia;
document.addEventListener('keydown', e=>{ if(e.key==='Escape' && document.body.classList.contains('conf-open')) fecharConferencia(); });
// abas de mês: os próximos ficam à vista; os outros, num seletor. Ano muito fora do normal ganha um alerta
const mesEstranho = m => { const d = (+m.slice(0,4) - +mesAtual().slice(0,4))*12 + (+m.slice(5) - +mesAtual().slice(5)); return d < -24 || d > 24; };
function desenharAbasMeses(){
  const box = $('cMeses'); if(!box) return;
  const cur = mesAtual(), qtd = m => st.contas.filter(c=>c.vencimento.startsWith(m)).length;
  const todos = new Set(st.contas.map(c=>c.vencimento.slice(0,7))); todos.add(st.cMes);
  const vis = new Set(); for(let k=-2; k<=3; k++) vis.add(mesMais(cur, k)); vis.add(st.cMes);
  const lista = [...vis].filter(m => m===st.cMes || qtd(m) || (m>=mesMais(cur,-1) && m<=mesMais(cur,1)) || m===cur).sort();
  const outros = [...todos].filter(m=>!lista.includes(m) && !mesEstranho(m)).sort();
  const estranhos = [...todos].filter(m=>!lista.includes(m) && mesEstranho(m)).sort();
  const chip = m => { const n = qtd(m), ruim = mesEstranho(m);
    return `<button type="button" class="${m===st.cMes?'on':''}${ruim?' ruim':''}" data-m="${m}"${ruim?' title="Vencimento com ano fora do comum: confira a data dessas contas"':''}>${ruim?'⚠ ':''}${nomeMesC(m)}${m===cur?'<i>hoje</i>':''}${n?`<em>${n}</em>`:''}</button>`; };
  box.innerHTML = lista.map(chip).join('') + estranhos.map(chip).join('')
    + (outros.length ? `<select class="coutros" aria-label="Outros meses"><option value="">Outros meses</option>${outros.map(m=>`<option value="${m}">${nomeMesC(m)} · ${qtd(m)}</option>`).join('')}</select>` : '');
  box.querySelectorAll('[data-m]').forEach(b=>b.onclick=()=>{ st.cMes = b.dataset.m; desenharContas(); });
  const sel = box.querySelector('.coutros'); if(sel) sel.onchange = () => { if(sel.value){ st.cMes = sel.value; desenharContas(); } };
  const on = box.querySelector('.on'); if(on) on.scrollIntoView({block:'nearest', inline:'center'});
}
// resumo do mês em 3 blocos: a pagar, pagas e o que pode estar faltando do mês anterior
function desenharKpisContas(){
  const box = $('cKpis'); if(!box) return;
  const doMes = st.contas.filter(c=>c.vencimento.startsWith(st.cMes));
  const soma = l => brl(l.reduce((t,c)=>t+c.valor,0));
  const pg = doMes.filter(c=>c.pago), ab = doMes.filter(c=>!c.pago), banco = ab.filter(c=>c.incluido), fora = ab.filter(c=>!c.incluido);
  const falta = (st.cFalta || []), ant = nomeMesC(mesMais(st.cMes, -1));
  const vencidas = ab.filter(c=>c.vencimento<hojeISO());
  box.innerHTML = `<div class="ckpi"><span>A pagar em ${nomeMesC(st.cMes)}</span><b>${soma(ab)}</b><small>${ab.length} conta(s)${ab.length ? ` · ${banco.length} no banco · <span class="${fora.length?'ctnada':''}">${fora.length} fora do banco</span>` : ''}${vencidas.length ? ` · <span class="ctnada">${vencidas.length} vencida(s)</span>` : ''}</small></div>`
    + `<div class="ckpi"><span>Pagas</span><b class="ctpg">${soma(pg)}</b><small>${pg.length} de ${doMes.length} conta(s)</small></div>`
    + (falta.length
      ? `<button type="button" class="ckpi alerta" id="bRevisar"><span>Podem estar faltando</span><b>${falta.length} conta(s)</b><small>de ${ant} · ${soma(falta)} <u>Revisar →</u></small></button>`
      : `<button type="button" class="ckpi" id="bRevisar"><span>Conferência com ${ant}</span><b class="ctpg">✓ Em dia</b><small>nada ficou para trás · <u>ver</u></small></button>`);
  $('bRevisar').onclick = abrirConferencia;
}
function totalContasMes(){
  const doMes = st.contas.filter(c=>c.vencimento.startsWith(st.cMes));
  $('cTotal').textContent = doMes.length ? `${doMes.length} conta(s) · total ${brl(doMes.reduce((t,c)=>t+c.valor,0))}` : '';
  desenharKpisContas();
}
const SITUACAO = { apagar:['A pagar','ap'], banco:['No banco','bc'], pago:['Paga','pg'] };
const situacaoDe = c => c.pago ? 'pago' : c.incluido ? 'banco' : 'apagar';
function pintarSituacao(b, c){ const [t, k] = SITUACAO[situacaoDe(c)]; b.className = 'cstb '+k; b.textContent = t;
  b.title = situacaoDe(c)==='apagar' ? 'Clique quando incluir no banco' : situacaoDe(c)==='banco' ? 'Clique quando for paga' : 'Clique para voltar para "a pagar"'; }
function desenharContas(){
  const tb=$('cLista'); tb.innerHTML=''; ordenarContas();
  const hoje=hojeISO(); resumoContas();
  st.cMes = st.cMes || mesAtual();
  const doMes = st.contas.filter(c=>c.vencimento.startsWith(st.cMes));
  desenharAbasMeses(); desenharConferencia(); desenharPasta();
  if(!$('nData').value || !$('nData').value.startsWith(st.cMes)) $('nData').value = st.cMes===hoje.slice(0,7) ? hoje : st.cMes+'-01';
  totalContasMes();
  if(!doMes.length) tb.innerHTML=`<tr class="cvaziol"><td colspan="6">Nenhuma conta em ${nomeMesC(st.cMes)}. Use <b>+ Nova conta</b>, cole do Excel (em <b>Mais</b>) ou inclua as do mês anterior pela conferência.</td></tr>`;
  for(const c of doMes){
    const tr=document.createElement('tr'); tr.className = c.vencimento<hoje && !c.pago ? 'pass' : '';
    tr.innerHTML = `<td><input maxlength="120" aria-label="Recebedor"></td><td class="cv2"><input inputmode="decimal" aria-label="Valor"></td><td class="cd2"><input type="date" aria-label="Vencimento"></td><td class="cst"><button type="button"></button></td><td class="cpdf"></td><td class="ca"><button class="x" title="Apagar conta" type="button">×</button></td>`;
    celulaPdf(tr.querySelector('.cpdf'), c);
    const [iR,iV,iD] = tr.querySelectorAll('input');
    tr.classList.toggle('cpaga', !!c.pago);
    const bS = tr.querySelector('.cst button'); pintarSituacao(bS, c);
    bS.onclick = async () => {
      const prox = { apagar:{incluido:true, pago:false}, banco:{incluido:true, pago:true}, pago:{incluido:false, pago:false} }[situacaoDe(c)];
      const antes = { incluido:c.incluido, pago:c.pago }; Object.assign(c, prox); pintarSituacao(bS, c); tr.classList.toggle('cpaga', !!c.pago);
      try{ Object.assign(c, await api('contas?id='+c.id,{method:'PUT', body:prox})); pintarSituacao(bS, c); totalContasMes(); desenharCalendario(); }
      catch(e){ Object.assign(c, antes); pintarSituacao(bS, c); tr.classList.toggle('cpaga', !!c.pago); falha(e); } };
    iR.value=c.recebedor; iR.title=c.recebedor; iV.value=brl2(c.valor); iD.value=c.vencimento;
    const salvar = async () => {
      const novo={ recebedor:iR.value.trim(), valor:lerValor(iV.value), vencimento:iD.value };
      if(novo.recebedor===c.recebedor && novo.valor===c.valor && novo.vencimento===c.vencimento) return;
      if(!novo.recebedor || isNaN(novo.valor) || !novo.vencimento){ tr.classList.add('erro'); return toast('Preencha recebedor, valor e data.'); }
      tr.classList.remove('erro'); tr.classList.add('salvando'); const mudouData = novo.vencimento!==c.vencimento;
      try{ Object.assign(c, await api('contas?id='+c.id,{method:'PUT', body:novo})); tr.classList.remove('salvando'); tr.classList.toggle('pass', c.vencimento<hojeISO() && !c.pago); iV.value=brl2(c.valor); iR.title=c.recebedor; desenharCalendario(); toast('Conta salva'); if(mudouData) desenharContas(); else { resumoContas(); totalContasMes(); } }
      catch(e){ tr.classList.remove('salvando'); tr.classList.add('erro'); falha(e); }
    };
    [iR,iV,iD].forEach(i=>{ i.addEventListener('change', salvar); i.addEventListener('keydown', e=>{ if(e.key==='Enter') i.blur(); }); });
    tr.querySelector('.x').onclick = async () => {
      if(!await confirmar('Apagar esta conta?', `${c.recebedor} · R$ ${brl2(c.valor)} · ${c.vencimento.split('-').reverse().join('/')}`)) return;
      try{ await api('contas?id='+c.id,{method:'DELETE'}); st.contas=st.contas.filter(x=>x!==c); desenharContas(); desenharCalendario(); }catch(e){ falha(e); }
    };
    tb.append(tr);
  }
}
async function adicionarConta(){
  const item={ recebedor:$('nRec').value.trim(), valor:lerValor($('nVal').value), vencimento:$('nData').value };
  if(!item.recebedor) return $('nRec').focus();
  if(isNaN(item.valor)) { toast('Valor inválido. Use por exemplo 1.234,56'); return $('nVal').focus(); }
  if(!item.vencimento) return $('nData').focus();
  $('bAddConta').disabled=true;
  try{
    const r = await api('contas',{method:'POST', body:{empresaId:st.emp.id, itens:[item]}});
    st.contas.push(...r); $('nRec').value=''; $('nVal').value=''; $('nRec').focus();
    st.cMes=item.vencimento.slice(0,7); desenharContas(); st.calMes=item.vencimento.slice(0,7); desenharCalendario(); toast('Conta adicionada');
  }catch(e){ falha(e); }
  $('bAddConta').disabled=false;
}
$('cNova').onsubmit = e => { e.preventDefault(); adicionarConta(); };
$('cNova').addEventListener('keydown', e=>{ if(e.key==='Escape') fecharNovaConta(); });
function abrirNovaConta(){ $('cNova').hidden = false; $('bNovaConta').hidden = true; setTimeout(()=>$('nRec').focus(), 30); }
function fecharNovaConta(){ $('cNova').hidden = true; $('bNovaConta').hidden = false; }
$('bNovaConta').onclick = abrirNovaConta;
$('bNovaFechar').onclick = fecharNovaConta;
// menus "Mais" (contas a pagar, extratos): abre no botão, fecha ao escolher, ao clicar fora ou com Esc
function fecharMenus(exceto){ document.querySelectorAll('.cmenu').forEach(m=>{ if(m===exceto) return; m.querySelector('.cmenupop').hidden = true; m.querySelector('.cmais').setAttribute('aria-expanded','false'); }); }
document.querySelectorAll('.cmenu').forEach(m=>{
  const b = m.querySelector('.cmais'), pop = m.querySelector('.cmenupop');
  b.onclick = e => { e.stopPropagation(); fecharMenus(m); const abre = pop.hidden; pop.hidden = !abre; b.setAttribute('aria-expanded', String(abre)); };
  pop.addEventListener('click', () => setTimeout(()=>fecharMenus(), 0));
});
document.addEventListener('click', e => { if(!e.target.closest('.cmenu')) fecharMenus(); });
document.addEventListener('keydown', e => { if(e.key==='Escape') fecharMenus(); });
$('nVal').addEventListener('blur', () => { const v=lerValor($('nVal').value); if(!isNaN(v)) $('nVal').value=brl2(v); });

function lerColagem(txt){
  const ok=[], ruins=[];
  for(const linha of txt.split(/\r?\n/)){
    if(!linha.trim()) continue;
    let cols = linha.split('\t'); if(cols.length<3) cols = linha.split(';');
    cols = cols.map(c=>c.trim()).filter((c,i)=>c!==''||i<3);
    if(cols.length<3){ ruins.push(linha); continue; }
    // aceita as colunas em qualquer ordem: acha a data e o valor, o resto é o nome
    let iD = cols.findIndex(c=>lerData(c)), iV = cols.findIndex((c,i)=>i!==iD && !isNaN(lerValor(c)));
    if(iD<0 || iV<0){ ruins.push(linha); continue; }
    const nome = cols.filter((c,i)=>i!==iD && i!==iV).join(' ').trim();
    if(!nome){ ruins.push(linha); continue; }
    ok.push({ recebedor:nome.slice(0,120), valor:lerValor(cols[iV]), vencimento:lerData(cols[iD]) });
  }
  return {ok, ruins};
}
$('bColar').onclick = () => { $('tColar').value=''; $('colarMsg').textContent=''; $('mColar').hidden=false; setTimeout(()=>$('tColar').focus(),50); };
$('bColarNao').onclick = () => $('mColar').hidden=true;
$('tColar').oninput = () => { const {ok,ruins}=lerColagem($('tColar').value); $('colarMsg').textContent = ok.length||ruins.length ? `${ok.length} conta(s) reconhecida(s)`+(ruins.length?` · ${ruins.length} linha(s) ignorada(s) (títulos ou incompletas)`:'') : ''; };
$('bColarSim').onclick = async () => {
  const {ok} = lerColagem($('tColar').value);
  if(!ok.length) return $('colarMsg').textContent='Nenhuma conta reconhecida. Confira se há recebedor, valor e data em cada linha.';
  $('bColarSim').disabled=true;
  try{
    for(let i=0;i<ok.length;i+=300){ const r=await api('contas',{method:'POST', body:{empresaId:st.emp.id, itens:ok.slice(i,i+300)}}); st.contas.push(...r); }
    $('mColar').hidden=true; desenharContas(); desenharCalendario(); toast(`${ok.length} conta(s) importada(s)`);
  }catch(e){ $('colarMsg').textContent=e.message; }
  $('bColarSim').disabled=false;
};

/* calendário no preview do consultor (mesma página que o cliente vê) */
function desenharCalendario(){
  if(!st.emp) return;
  const velho = REPORT_EL.querySelector('.cal-page');
  if(!st.emp.contas){ if(velho) velho.remove(); return; }
  const mesCal = st.calMes || mesAtual();
  anexarCalendario(st.contas.concat(st.emp.contratos ? parcelasNoCalendario(st.contratos) : [], st.emp.repasses ? repassesNoCalendario(st.rep, mesCal) : []), mesCal);
}
function desenharExtras(){ anexarRepasses(st.emp && st.emp.repasses ? st.rep : null); anexarContratos(st.emp && st.emp.contratos ? st.contratos : null); desenharCalendario(); }
REPORT_EL.addEventListener('click', e => {
  const b = e.target.closest('[data-cal]'); if(!b) return;
  const d = +b.dataset.cal; st.calMes = d===0 ? mesAtual() : mesMais(st.calMes||mesAtual(), d); desenharCalendario();
});


/* ---------- contratos ---------- */
async function carregarContratos(){
  st.contratos = [];
  if(st.emp && st.emp.contratos){ try{ st.contratos = await api('contratos?empresa='+st.emp.id); }catch(e){ falha(e); } }
  desenharContratos();
}
const dataBRc = iso => iso.split('-').reverse().join('/');
function mudouContratos(){ desenharContratos(); desenharExtras(); }
function desenharContratos(){
  const box=$('ctrLista'); box.innerHTML='';
  const { lista } = resumoContratos(st.contratos);
  const saldo = lista.reduce((t,c)=>t+c.saldo,0);
  $('ctrResumo').textContent = st.contratos.length ? `${lista.filter(c=>c.faltam).length} ativo(s) · falta pagar ${curto(saldo)}` : 'nenhum contrato cadastrado';
  if(!st.contratos.length) box.innerHTML='<div class="nodata" style="margin-top:10px">Clique em "+ Novo contrato" para começar.</div>';
  const hoje=hojeISO();
  st.contratos.forEach((c,k)=>{
    c.parcelas.sort((a,b)=>a.vencimento.localeCompare(b.vencimento));
    const r=lista[k];
    const card=document.createElement('div'); card.className='ctrcard'; card.style.borderLeft='4px solid '+r.cor;
    card.innerHTML=`<div class="ctrh"><input class="nome" maxlength="120" placeholder="Nome do contrato" title="Nome do contrato · clique para editar"><span class="res"></span>
        <button class="btn sm" data-a="gerar" type="button">Início e parcelas</button><button class="btn sm danger" data-a="apagar" type="button">Excluir</button></div>
      <div class="cscroll"><table class="ctab"><thead><tr><th class="n">Nº</th><th class="cd2">Vencimento</th><th class="cv2">Valor (R$)</th><th class="ca"></th></tr></thead><tbody></tbody>
        <tbody><tr class="novo"><td class="n">novo</td><td class="cd2"><input type="date" data-n="d"></td><td class="cv2"><input inputmode="decimal" placeholder="0,00" data-n="v"></td><td class="ca"><label class="entchk" title="Marque se for parcela de entrada"><input type="checkbox" data-n="e"> entrada</label><button class="btn sm primary" data-a="add" type="button">+<span class="lbl"> Linha</span></button></td></tr></tbody></table></div>`;
    const iNome=card.querySelector('input.nome'); iNome.value=c.nome;
    card.querySelector('.res').textContent = r.total ? `início ${dataBRc(r.inicio.vencimento)} · ${r.pagas}/${r.total} paga(s) · já pago ${brl(r.pago)} · falta ${brl(r.saldo)}` : 'sem parcelas';
    iNome.addEventListener('change', async ()=>{ const nome=iNome.value.trim(); if(!nome||nome===c.nome){ iNome.value=c.nome; return; }
      try{ Object.assign(c, await api('contratos?id='+c.id,{method:'PUT', body:{nome}})); toast('Contrato renomeado'); desenharExtras(); }catch(e){ falha(e); iNome.value=c.nome; } });
    iNome.addEventListener('keydown', e=>{ if(e.key==='Enter') iNome.blur(); });
    const tb=card.querySelector('tbody');
    const nEnt=c.parcelas.filter(p=>p.entrada).length, nMen=c.parcelas.length-nEnt; let kE=0, kM=0;
    c.parcelas.forEach((p,i)=>{
      const tr=document.createElement('tr'); tr.className = (p.vencimento<hoje ? 'pass' : '') + (p.entrada ? ' ent' : '');
      tr.innerHTML=`<td class="n">${p.entrada ? `Entrada ${++kE}/${nEnt}` : `${++kM}/${nMen}`}</td><td class="cd2"><input type="date"></td><td class="cv2"><input inputmode="decimal"></td><td class="ca"><button class="x" type="button" title="Apagar parcela">×</button></td>`;
      const [iD,iV]=tr.querySelectorAll('input'); iD.value=p.vencimento; iV.value=brl2(p.valor);
      const salvar = async ()=>{ const novo={vencimento:iD.value, valor:lerValor(iV.value)};
        if(novo.vencimento===p.vencimento && novo.valor===p.valor) return;
        if(!novo.vencimento || isNaN(novo.valor)){ tr.className='erro'; return toast('Preencha data e valor.'); }
        tr.className='salvando'; novo.entrada=!!p.entrada;
        try{ Object.assign(p, await api('contratos?parcela='+p.id,{method:'PUT', body:novo})); toast('Parcela salva'); mudouContratos(); }catch(e){ tr.className='erro'; falha(e); } };
      [iD,iV].forEach(x=>{ x.addEventListener('change', salvar); x.addEventListener('keydown', e=>{ if(e.key==='Enter') x.blur(); }); });
      tr.querySelector('.x').onclick = async ()=>{ try{ await api('contratos?parcela='+p.id,{method:'DELETE'}); c.parcelas=c.parcelas.filter(x=>x!==p); mudouContratos(); }catch(e){ falha(e); } };
      tb.append(tr);
    });
    const nD=card.querySelector('[data-n="d"]'), nV=card.querySelector('[data-n="v"]');
    // sugere a data um mês depois da última parcela
    const mens=c.parcelas.filter(p=>!p.entrada), ult=mens[mens.length-1]; if(ult) nD.value=somaMes(ult.vencimento,1);
    if(ult) nV.value=brl2(ult.valor);
    const add = async ()=>{ const it={vencimento:nD.value, valor:lerValor(nV.value), entrada:card.querySelector('[data-n="e"]').checked};
      if(!it.vencimento) return nD.focus(); if(isNaN(it.valor)) return nV.focus();
      try{ const r2=await api('contratos',{method:'POST', body:{contratoId:c.id, itens:[it]}}); c.parcelas.push(...r2); mudouContratos(); toast(it.entrada ? 'Entrada adicionada' : 'Parcela adicionada'); }catch(e){ falha(e); } };
    card.querySelector('[data-a="add"]').onclick=add;
    [nD,nV].forEach(x=>x.addEventListener('keydown', e=>{ if(e.key==='Enter'){ e.preventDefault(); add(); } }));
    card.querySelector('[data-a="gerar"]').onclick=()=>abrirGerar(c);
    card.querySelector('[data-a="apagar"]').onclick=async ()=>{
      if(!await confirmar('Excluir o contrato '+c.nome+'?','O contrato e todas as parcelas saem do painel e do calendário do cliente.')) return;
      try{ await api('contratos?id='+c.id,{method:'DELETE'}); st.contratos=st.contratos.filter(x=>x!==c); mudouContratos(); toast('Contrato excluído'); }catch(e){ falha(e); } };
    box.append(card);
  });
}
function somaMes(iso, n){ const [a,m,d]=iso.split('-').map(Number); const alvo=new Date(a,m-1+n,1); const ult=new Date(alvo.getFullYear(),alvo.getMonth()+1,0).getDate(); return isoDe(new Date(alvo.getFullYear(),alvo.getMonth(),Math.min(d,ult))); }
$('bNovoCtr').onclick = () => abrirGerar(null);
let gerarCtr=null;
// c = null → contrato novo (só é criado ao confirmar, já com o nome)
function abrirGerar(c){
  gerarCtr=c;
  $('gerarT').textContent = c ? 'Gerar parcelas' : 'Novo contrato';
  $('gerarSub').textContent = c ? 'Cria as parcelas mensais que faltam entre o início e o fim do contrato. Meses que já têm parcela não são duplicados.'
                                : 'Informe o início e o total de parcelas: o painel cria todas, e as já vencidas contam como pagas.';
  $('bGerarSim').textContent = c ? 'Gerar parcelas' : 'Criar contrato';
  const todasP=c ? c.parcelas.slice().sort((a,b)=>a.vencimento.localeCompare(b.vencimento)) : [];
  const ps=todasP.filter(p=>!p.entrada), ents=todasP.filter(p=>p.entrada);
  $('gEQtd').value = ents.length || ''; $('gEVal').value = ents.length ? brl2(ents[0].valor) : ''; $('gEData').value = ents.length ? ents[0].vencimento : '';
  const ult=ps[ps.length-1];
  $('gNome').value = c ? c.nome : '';
  $('gVal').value = ult? brl2(ult.valor) : ''; $('gQtd').value = ps.length || ''; $('gData').value = ps.length ? ps[0].vencimento : '';
  infoGerar(); $('mGerar').hidden=false; setTimeout(()=>$(c?'gVal':'gNome').focus(),50);
}
// parcelas do contrato: do início, uma por mês; pula meses que já têm parcela
function planoGerar(){
  const ini=$('gData').value, qtd=+$('gQtd').value, valor=lerValor($('gVal').value);
  if(!ini || !(qtd>=1 && qtd<=360)) return null;
  const tem=new Set((gerarCtr? gerarCtr.parcelas : []).filter(p=>!p.entrada).map(p=>p.vencimento.slice(0,7)));
  const todas=Array.from({length:qtd},(_,i)=>somaMes(ini,i));
  const novas=todas.filter(d=>!tem.has(d.slice(0,7))).map(vencimento=>({ vencimento, valor }));
  const hoje=hojeISO(), pagas=todas.filter(d=>d<hoje).length;
  return { novas, pagas, faltam:qtd-pagas, fim:todas[todas.length-1], valor };
}
function infoGerar(){
  const pl=planoGerar(), el=$('gInfo');
  if(!pl){ el.textContent='As parcelas com data passada contam como pagas e entram em "Já pago" no painel do cliente.'; return; }
  const v = isNaN(pl.valor) ? '' : ` · já pago ${brl(pl.pagas*pl.valor)}`;
  el.textContent = `${pl.pagas} paga(s)${v} · ${pl.faltam} a pagar · última em ${dataBRc(pl.fim)}`
    + (gerarCtr && gerarCtr.parcelas.length ? ` · ${pl.novas.length} parcela(s) nova(s) a criar` : '');
}
['gData','gQtd','gVal'].forEach(id=>$(id).addEventListener('input', infoGerar));
$('bGerarNao').onclick = () => $('mGerar').hidden=true;
$('fGerar').onsubmit = async ev => {
  ev.preventDefault();
  const nome=$('gNome').value.trim(), valor=lerValor($('gVal').value), qtd=+$('gQtd').value, ini=$('gData').value;
  if(!nome) return toast('Dê um nome ao contrato.');
  if(isNaN(valor)) return toast('Valor inválido. Use por exemplo 1.234,56');
  if(!(qtd>=1 && qtd<=360) || !ini) return toast('Confira a quantidade e a data.');
  const itens = planoGerar().novas;
  // entradas: só cria as que faltam (as que já existem continuam)
  const eQtd=+$('gEQtd').value||0, eVal=lerValor($('gEVal').value), eIni=$('gEData').value;
  if(eQtd>0){
    if(isNaN(eVal) || !eIni) return toast('Preencha o valor e a data da 1ª entrada.');
    const jaE=(gerarCtr? gerarCtr.parcelas : []).filter(p=>p.entrada).length;
    for(let i=jaE;i<eQtd;i++) itens.push({ vencimento:somaMes(eIni,i), valor:eVal, entrada:true });
  }
  if(gerarCtr && !itens.length && nome===gerarCtr.nome) return toast('Todos esses meses já têm parcela. Aumente o total ou mude o início.');
  $('bGerarSim').disabled=true;
  try{
    if(!gerarCtr){ gerarCtr = await api('contratos',{method:'POST', body:{empresaId:st.emp.id, nome}}); st.contratos.push(gerarCtr); }
    else if(nome!==gerarCtr.nome) Object.assign(gerarCtr, await api('contratos?id='+gerarCtr.id,{method:'PUT', body:{nome}}));
    if(itens.length){ const r=await api('contratos',{method:'POST', body:{contratoId:gerarCtr.id, itens}}); gerarCtr.parcelas.push(...r); }
    $('mGerar').hidden=true; mudouContratos(); toast(itens.length ? itens.length+' parcela(s) criada(s)' : 'Contrato salvo'); }
  catch(e){ falha(e); }
  $('bGerarSim').disabled=false;
};


/* ---------- barra lateral e visão geral ---------- */
prepararLateral();
vigiarPaginas($('sbPaginas'));
$('sbHome').onclick = ev => { ev.preventDefault(); location.hash='financeiro'; };
$('sbSetor').onclick = ev => { const b=ev.target.closest('button'); if(!b) return; fecharLateralMobile(); location.hash = b.dataset.s; };
$('sbNova').onclick = () => { fecharLateralMobile(); abrirForm(null); };
$('sbSair').onclick = () => $('bSair').click();
// A tela da empresa mostra só o painel (igual ao do cliente). As ferramentas abrem pela barra lateral, uma de cada vez.
function ferramenta(id){
  const v = $('v-emp'); document.querySelectorAll('#v-emp .ferr-on').forEach(x=>x.classList.remove('ferr-on'));
  if(id){ v.dataset.ferr = id; $(id).classList.add('ferr-on'); } else delete v.dataset.ferr;
  document.querySelectorAll('[data-ir],#sbLink').forEach(a=>a.classList.toggle('on', !!id && (a.dataset.ir===id || (a.id==='sbLink' && id==='shareBox'))));
  const nome = st.emp ? st.emp.nome : '';
  $('eVoltar').textContent = id ? `← Painel ${nome ? 'da ' + nome : 'da empresa'}` : '← Todas as empresas';
  window.scrollTo({top:0});
}
$('eVoltar').addEventListener('click', ev=>{ if($('v-emp').dataset.ferr){ ev.preventDefault(); ferramenta(null); } });
$('sbLink').onclick = ev => { ev.preventDefault(); fecharLateralMobile(); ferramenta('shareBox'); $('bShare').click(); };
document.querySelectorAll('[data-ir]').forEach(a=>a.onclick = ev => { ev.preventDefault(); fecharLateralMobile(); ferramenta(a.dataset.ir); });
// páginas do painel na barra lateral: voltam para o painel antes de pular
$('sbPaginas').addEventListener('click', ()=>{ if($('v-emp').dataset.ferr) ferramenta(null); }, true);
$('sbBusca').addEventListener('input', desenharLateral);

function desenharLateral(){
  const q = norm($('sbBusca').value), box = $('sbEmp'), atual = st.emp && st.emp.id;
  if(!$('v-fiscal').hidden) return;
  const lista = st.empresas.filter(e=>!q || norm(e.nome).includes(q));
  box.innerHTML = lista.length ? '' : `<div class="sbvazio">${st.empresas.length ? 'Nenhuma empresa encontrada.' : 'Nenhuma empresa ainda.'}</div>`;
  for(const e of lista){
    const a=document.createElement('a'); a.className='sbi emp'+(e.id===atual?' on':''); a.href='#e-'+e.id;
    const u=e.ultimo, val = u && typeof u.rl==='number' ? `<em class="${u.rl<0?'neg':''}">${esc(curto(u.rl))}</em>` : (e.temSenha ? '' : '<em class="alerta">sem senha</em>');
    a.innerHTML = `${avHTML(e,'sbav','i')}<span>${esc(e.nome)}</span>${val}`;
    box.append(a);
  }
  $('sbHome').classList.toggle('on', !atual && !$('v-home').hidden);
  $('sbEmpNav').hidden = !st.emp;
  if(st.emp){
    $('sbEmpNome').textContent = st.emp.nome;
    document.querySelector('[data-ir="contasBox"]').hidden = !st.emp.contas;
    document.querySelector('[data-ir="contratosBox"]').hidden = !st.emp.contratos;
    document.querySelector('[data-ir="repBox"]').hidden = !st.emp.repasses;
    document.querySelector('[data-ir="extBox"]').hidden = !st.emp.extratos;
    document.querySelector('[data-ir="cartBox"]').hidden = !st.emp.extratos;
    document.querySelector('[data-ir="fatBox"]').hidden = !st.emp.extratos;
    document.querySelector('[data-ir="consBox"]').hidden = !st.emp.extratos;
  }
}

// resumo da carteira de empresas no topo da tela inicial
function desenharVisao(){
  const es = st.empresas, hoje = Date.now(), DIAS = 864e5;
  const com = es.filter(e=>e.ultimo && typeof e.ultimo.rb==='number');
  const hojeIso = hojeISO(), deHoje = e => !!(e.ultimo && isoDe(new Date(e.ultimo.enviadoEm))===hojeIso);
  const emDia = es.filter(deHoje);
  const rb = com.reduce((t,e)=>t+e.ultimo.rb,0), rl = com.reduce((t,e)=>t+e.ultimo.rl,0);
  const pos = com.filter(e=>e.ultimo.rl>=0).length;
  const pend = [];
  for(const e of es){
    if(!e.temSenha) pend.push([e, 'Sem senha: o cliente ainda não consegue abrir o painel', 'Definir senha']);
    if(!e.ultimo) pend.push([e, 'Nenhuma planilha enviada ainda', 'Enviar planilha']);
    else if(!deHoje(e)) pend.push([e, `Planilha de hoje ainda não enviada · última em ${diaBR(e.ultimo.enviadoEm)}`, 'Enviar planilha']);
  }
  const k = (l,v,d,c,ic) => `<div class="okpi" style="--c:${c}"><div class="oic">${ICON[ic]}</div><div class="ol">${l}</div><div class="ov">${v}</div><div class="od">${d}</div></div>`;
  $('cardsSub').textContent = es.length ? `${es.length} cadastrada(s)` : '';
  $('ovw').innerHTML = !es.length ? `<div class="obem"><div class="oic big">${ICON.spark}</div><div><b>Bem-vindo ao painel</b><span>Cadastre a primeira empresa para começar. Depois é só arrastar a planilha do mês e mandar o link para o cliente.</span></div><button class="btn primary" type="button" onclick="abrirForm(null)">+ Cadastrar empresa</button></div>` :
    `<div class="okpis">
      ${k('Empresas', es.length, `${es.filter(e=>e.temSenha).length} com acesso liberado`, '#566BAF', 'users')}
      ${k('Planilhas de hoje', `${emDia.length} de ${es.length}`, emDia.length===es.length ? 'todas as empresas atualizadas hoje' : `faltam ${es.length-emDia.length} empresa(s) · ${dataCurta(hojeIso)}`, '#34c759', 'upload')}
      ${k('Receita somada', com.length? curto(rb) : '—', 'último mês de cada empresa', '#902884', 'chart')}
      ${k('Resultado somado', com.length? `<span class="${rl<0?'neg':''}">${curto(rl)}</span>` : '—', com.length? `${pos} de ${com.length} no positivo` : 'sem planilhas ainda', '#ff9500', 'bars')}
    </div>
    <div class="opend">
      <div class="oph"><h2>${pend.length ? 'Pendências' : 'Tudo em dia'}</h2><span>${pend.length ? pend.length+' item(ns) para resolver' : 'Nenhuma empresa precisa de atenção agora.'}</span></div>
      ${pend.length ? `<div class="olist">${pend.slice(0,st.verTodasPend ? 999 : 6).map(([e,t,acao])=>`<a class="oitem" href="#e-${esc(e.id)}">${avHTML(e,'sbav','i')}<div><b>${esc(e.nome)}</b><span>${esc(t)}</span></div><em>${acao} ›</em></a>`).join('')}</div>${pend.length>6 ? `<button type="button" class="btn sm opmais" onclick="st.verTodasPend=!st.verTodasPend; desenharVisao()">${st.verTodasPend ? 'Mostrar menos' : `Ver todas (${pend.length})`}</button>` : ''}`
        : `<div class="ook">${ICON.check}<span>Todas as empresas receberam a planilha de hoje (${dataCurta(hojeIso)}) e têm acesso liberado.</span></div>`}
    </div>`;
}


/* ---------- repasses a fornecedores ---------- */
async function carregarRepasses(){
  st.rep = null;
  if(st.emp && st.emp.repasses){ try{ st.rep = await api('repasses?empresa='+st.emp.id); }catch(e){ falha(e); } }
  desenharRepasses();
}
function desenharRepasses(){
  if(!st.emp || !st.emp.repasses) return;
  const rep = st.rep || { prazo: st.emp.repassePrazo || 10, itens: [] };
  $('repPrazo').value = rep.prazo;
  const R = resumoRepasses(rep), soma = l => l.reduce((t,i)=>t+i.v,0), atr = R.pend.filter(i=>i.atraso);
  $('repResumo').textContent = rep.itens.length
    ? `${R.pend.length} em aberto · ${curto(soma(R.pend))}${atr.length ? ` · ${atr.length} atrasado(s)` : ''}${R.antigos.length ? ` · ${R.antigos.length} antigo(s) para conferir` : ''}`
    : 'nenhuma planilha importada';
  $('repDrop').classList.toggle('mini', !!rep.itens.length); $('repBox').classList.toggle('temrep', !!rep.itens.length);
  st.repItens = R.pend.concat(R.antigos);
  $('repLista').innerHTML = !rep.itens.length ? '' : calendarioRepasses(R);
  $('repInfo').textContent = rep.itens.length
    ? `Última importação: ${rep.arquivo ? rep.arquivo+' · ' : ''}${rep.em ? dataBR(rep.em) : ''} · ${rep.itens.length} repasses dos últimos 13 meses + os em aberto. Prazo contado em dias úteis (sem fins de semana e feriados nacionais, bancários e de São Paulo).`
    : 'O prazo de pagamento é contado em dias úteis a partir da solicitação (sem fins de semana e feriados nacionais, bancários e da cidade de São Paulo).';
}
// calendário de repasses: cada pessoa aparece com o valor no dia em que precisa ser paga; clicar mostra os dados bancários
const COPIAR = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5"/></svg>';
const prazoRep = i => i.antigo ? 'Antigo sem "OK" na planilha: provavelmente já pago, confira' : i.atraso ? `${-i.dias} dia(s) útil(eis) de atraso` : i.dias===0 ? 'Vence hoje' : `Faltam ${i.dias} dia(s) útil(eis)`;
function chipRepasse(i){
  const k = st.repItens.indexOf(i), cls = i.antigo ? 'velho' : i.atraso ? 'atraso' : i.dias<=2 ? 'perto' : '';
  return `<button type="button" class="rchip ${cls}" data-ri="${k}" title="${esc(i.f||'—')} · ${brl(i.v)} · clique para ver os dados bancários"><b>${esc(i.f||'—')}</b><span>${brl(i.v)}</span></button>`;
}
function calendarioRepasses(R){
  const hoje = hojeISO(), mes = st.repMes = st.repMes || mesAtual(), [a,m] = mes.split('-').map(Number);
  const doMes = R.pend.filter(i=>i.vence.startsWith(mes));
  const porDia = {}; doMes.forEach(i=>{ (porDia[+i.vence.slice(8)] ||= []).push(i); });
  const soma = l => l.reduce((t,i)=>t+i.v,0);
  const primeiro = new Date(a,m-1,1).getDay(), nd = new Date(a,m,0).getDate();
  let cels = '';
  for(let k=0;k<primeiro;k++) cels += '<div class="cd fora"></div>';
  for(let d=1; d<=nd; d++){
    const iso = mes+'-'+String(d).padStart(2,'0'), l = porDia[d] || [];
    cels += `<div class="cd ${iso<hoje?'pass':''} ${iso===hoje?'hoje':''} ${new Date(a,m-1,d).getDay()%6===0?'fds':''}"><div class="cdh"><span class="dn">${d}</span>${l.length>1?`<span class="dt">${curto(soma(l))}</span>`:''}</div>${l.map(chipRepasse).join('')}</div>`;
  }
  for(let k=0;k<(7-(primeiro+nd)%7)%7;k++) cels += '<div class="cd fora"></div>';
  const agenda = Object.keys(porDia).map(Number).sort((x,y)=>x-y).map(d=>{ const iso = mes+'-'+String(d).padStart(2,'0');
    return `<div class="ag ${iso<hoje?'pass':''} ${iso===hoje?'hoje':''}"><div class="agd"><b>${d}</b><span>${DIAS_SEM[new Date(a,m-1,d).getDay()]}</span></div><div class="agl">${porDia[d].map(chipRepasse).join('')}</div></div>`; }).join('')
    || '<div class="nodata">Nenhum repasse para pagar neste mês.</div>';
  // atrasados de meses anteriores não aparecem na grade deste mês: ficam numa faixa acima dela
  const antes = mes===hoje.slice(0,7) ? R.pend.filter(i=>i.vence < mes+'-01') : [];
  const atr = R.pend.filter(i=>i.atraso);
  return `<div class="rkpis ckpis">
      <div class="ckpi"><span>A pagar em ${nomeMesC(mes)}</span><b>${brl(soma(doMes))}</b><small>${doMes.length} repasse(s)</small></div>
      <div class="ckpi ${atr.length?'alerta':''}"><span>Atrasados</span><b>${atr.length ? brl(soma(atr)) : '✓ Nenhum'}</b><small>${atr.length ? `${atr.length} repasse(s) depois do prazo de ${R.prazo} dias úteis` : 'tudo dentro do prazo'}</small></div>
      <div class="ckpi"><span>Em aberto no total</span><b>${brl(soma(R.pend))}</b><small>${R.pend.length} repasse(s) a pagar</small></div>
    </div>
    <div class="calnav"><button type="button" data-rcal="-1" aria-label="Mês anterior">‹</button><b>${nomeMes(mes)}</b><button type="button" data-rcal="1" aria-label="Próximo mês">›</button>${mes===hoje.slice(0,7)?'':'<button type="button" data-rcal="0" class="hojeb">Hoje</button>'}</div>
    ${antes.length ? `<div class="ratras"><span>Atrasados de meses anteriores</span><div>${antes.map(chipRepasse).join('')}</div></div>` : ''}
    <div class="cal rcal"><div class="calh">${DIAS_SEM.map(d=>`<div>${d}</div>`).join('')}</div><div class="calg">${cels}</div></div>
    <div class="agenda">${agenda}</div>
    ${R.antigos.length ? `<details class="rantigos"><summary>${R.antigos.length} repasse(s) antigo(s) sem "OK" na planilha (mais de 60 dias) · provavelmente já pagos, confira<span>fora dos totais</span></summary><div class="ratras sem">${R.antigos.map(chipRepasse).join('')}</div></details>` : ''}`;
}
$('repLista').addEventListener('click', e=>{
  const n = e.target.closest('[data-rcal]');
  if(n){ const v = +n.dataset.rcal; st.repMes = v ? mesMais(st.repMes || mesAtual(), v) : mesAtual(); desenharRepasses(); return; }
  const c = e.target.closest('[data-ri]'); if(c) abrirRepasse(st.repItens[+c.dataset.ri]);
});
function abrirRepasse(i){
  if(!i) return;
  const banc = dadosBanc(i), cls = i.antigo ? 'velho' : i.atraso ? 'atraso' : i.dias<=2 ? 'perto' : '';
  $('mRepBox').innerHTML = `<button type="button" class="cconfx rfecha" title="Fechar (Esc)">×</button>
    <div class="rmh"><i class="sbav">${esc(iniciaisPessoa(i.f||'?'))}</i><div><h3>${esc(i.f||'—')}</h3>${i.b?`<small>${esc(i.b)}</small>`:''}</div></div>
    <div class="rmv">${brl(i.v)}</div>
    <div class="rst ${cls}">${prazoRep(i)}</div>
    <div class="rmdados">${banc
      ? `<span>Dados bancários</span><div class="rmlin">${[i.fb && ['Banco', String(i.fb)], i.ag && ['Agência', i.ag], i.cc && [i.tc || 'Conta', i.cc], i.pix && ['PIX', i.pix]].filter(Boolean).map(([k,v])=>`<button type="button" class="rbanc" data-copia="${esc(v)}" title="Copiar ${esc(k)}"><small>${esc(k)}</small><span>${esc(v)}</span>${COPIAR}</button>`).join('')}</div>
         <button type="button" class="btn sm primary rcopiatudo" data-copia="${esc(dadosBanc(i,false))}">Copiar tudo</button>`
      : '<span>Dados bancários</span><div class="rsemb">A planilha não traz os dados bancários desta pessoa.</div>'}</div>
    <div class="rmdatas"><div><span>Solicitado</span><b>${i.s.split('-').reverse().join('/')}</b></div><div><span>Pagar até</span><b>${i.vence.split('-').reverse().join('/')}</b></div></div>`;
  $('mRep').hidden = false; setTimeout(()=>$('mRepBox').querySelector('.rfecha').focus(), 30);
}
const iniciaisPessoa = n => String(n).replace(/[^\p{L}\s]/gu,' ').trim().split(/\s+/).filter(Boolean).map((p,k,a)=>k===0||k===a.length-1?p[0]:'').join('').slice(0,2).toUpperCase() || '?';
$('mRep').addEventListener('click', e=>{
  if(e.target===$('mRep') || e.target.closest('.rfecha')){ $('mRep').hidden = true; return; }
  const b = e.target.closest('[data-copia]'); if(!b) return;
  navigator.clipboard.writeText(b.dataset.copia).then(()=>{ toast('Copiado: '+b.dataset.copia); b.classList.add('ok'); setTimeout(()=>b.classList.remove('ok'), 1200); }, ()=>toast('Não consegui copiar'));
});
document.addEventListener('keydown', e=>{ if(e.key==='Escape' && !$('mRep').hidden) $('mRep').hidden = true; });
async function importarRepasses(file){
  if(!file || !st.emp) return;
  $('bRepImp').disabled = true; toast('Lendo a planilha de repasses…');
  try{
    await carregarXLSX();
    const wb = XLSX.read(await file.arrayBuffer(), {type:'array'});
    const r = lerPlanilhaRepasses(wb);
    st.rep = await api('repasses', {method:'POST', body:{ empresaId: st.emp.id, arquivo: file.name, itens: r.itens }});
    desenharRepasses(); desenharExtras();
    toast(`${r.itens.length.toLocaleString('pt-BR')} repasses importados da aba "${r.aba}"${r.ignoradas ? ` (${r.ignoradas} linha(s) sem valor ou data foram ignoradas)` : ''}`);
  }catch(e){ falha(e); }
  $('bRepImp').disabled = false; $('repFile').value = '';
}
$('bRepImp').onclick = () => $('repFile').click();
$('repDrop').onclick = () => $('repFile').click();
$('repFile').onchange = e => importarRepasses(e.target.files[0]);
// arrastar a planilha sobre o bloco: mostra a área de soltar (escondida quando já há repasses importados)
['dragover','dragenter'].forEach(t=>$('repBox').addEventListener(t, e=>{ e.preventDefault(); e.stopPropagation(); $('repDrop').classList.add('over'); $('repBox').classList.add('arrasta'); }));
$('repBox').addEventListener('dragleave', e=>{ e.preventDefault(); if(!e.relatedTarget || !$('repBox').contains(e.relatedTarget)){ $('repDrop').classList.remove('over'); $('repBox').classList.remove('arrasta'); } });
$('repBox').addEventListener('drop', e=>{ e.preventDefault(); e.stopPropagation(); $('repDrop').classList.remove('over'); $('repBox').classList.remove('arrasta'); $('drop').classList.remove('over');
  if(e.dataTransfer && e.dataTransfer.files[0]) importarRepasses(e.dataTransfer.files[0]); });
$('repPrazo').addEventListener('change', async () => {
  const prazo = Math.round(+$('repPrazo').value);
  if(!(prazo>=1 && prazo<=60)) return toast('Prazo entre 1 e 60 dias úteis.');
  try{ await api('repasses?empresa='+st.emp.id, {method:'PUT', body:{prazo}}); st.emp.repassePrazo = prazo;
    if(st.rep) st.rep.prazo = prazo; desenharRepasses(); desenharExtras(); toast(`Prazo de repasse: ${prazo} dias úteis`); }
  catch(e){ falha(e); }
});


/* ---------- arquivo anexado à conta a pagar (PDF ou imagem) ---------- */
const ANEXO_OK = /\.(pdf|png|jpe?g|webp|gif)$/i;
const extAnexo = c => { const m = String(c.anexo||'').match(/\.(pdf|png|jpe?g|webp|gif)$/i); return m ? m[1].toLowerCase().replace('jpeg','jpg') : 'pdf'; };
// fotos grandes (celular) são reduzidas no navegador para caber no limite de 3 MB
async function prepararAnexo(f){
  const ehImg = /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|heic)$/i.test(f.name);
  if(!ehImg && !/\.pdf$/i.test(f.name) && f.type!=='application/pdf') throw new Error('Escolha um PDF ou uma imagem (JPG, PNG, WebP).');
  if(!ehImg || f.size <= 3*1024*1024) { if(f.size > 3*1024*1024) throw new Error('O PDF pode ter no máximo 3 MB.'); return { nome:f.name, dados: await paraBase64(f) }; }
  const url = URL.createObjectURL(f);
  try{
    const img = await new Promise((ok, erro)=>{ const i = new Image(); i.onload = ()=>ok(i); i.onerror = ()=>erro(new Error('Não consegui abrir essa imagem (HEIC do iPhone: exporte como JPG).')); i.src = url; });
    let w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, 2400/Math.max(w,h)), q = .85, b64 = '';
    for(let t=0; t<6; t++){
      const cv = document.createElement('canvas'); cv.width = Math.round(w*k); cv.height = Math.round(h*k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      b64 = cv.toDataURL('image/jpeg', q).split(',')[1];
      if(b64.length*0.75 <= 3*1024*1024) break; k *= .8; q = Math.max(.6, q-.05);
    }
    return { nome: f.name.replace(/\.[^.]+$/,'') + '.jpg', dados: b64 };
  } finally { URL.revokeObjectURL(url); }
}
let pdfConta = null;
const CLIPE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m20.5 11.5-8.3 8.3a5.2 5.2 0 0 1-7.4-7.4l8.6-8.6a3.5 3.5 0 0 1 4.9 4.9l-8.5 8.6a1.7 1.7 0 0 1-2.5-2.5l7.9-7.9"/></svg>';
function celulaPdf(td, c){
  td.innerHTML = c.anexo
    ? `<span class="pdfok"><a class="clip on" href="${ANEXO_URL(c.id)}" target="_blank" rel="noopener" title="Ver ${extAnexo(c)==='pdf'?'PDF':'imagem'}: ${esc(c.anexo)}">${CLIPE}</a><button class="x clipx" type="button" title="Remover o arquivo">×</button></span>`
    : `<button class="clip pdfadd" type="button" title="Anexar PDF ou imagem (JPG, PNG, WebP)">${CLIPE}</button>`;
  const add = td.querySelector('.pdfadd');
  if(add) add.onclick = () => { pdfConta = { c, td }; $('pdfFile').click(); };
  const rm = td.querySelector('.pdfok .x');
  if(rm) rm.onclick = async () => {
    if(!await confirmar('Remover o arquivo?', `${c.anexo} · ${c.recebedor}`, 'Remover')) return;
    try{ await api('anexos?conta='+c.id, {method:'DELETE'}); c.anexo=null; celulaPdf(td, c); desenharCalendario(); toast('Arquivo removido'); }catch(e){ falha(e); }
  };
}
const paraBase64 = f => new Promise((ok, erro) => { const r=new FileReader(); r.onload=()=>ok(String(r.result).split(',')[1]||''); r.onerror=()=>erro(new Error('Não consegui ler o arquivo.')); r.readAsDataURL(f); });
$('pdfFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value=''; const alvo = pdfConta; pdfConta = null;
  if(!f || !alvo) return;
  alvo.td.innerHTML = '<span class="clip envia" title="Enviando…"></span>';
  try{ const r = await api('anexos?conta='+alvo.c.id, {method:'POST', body: await prepararAnexo(f)});
    alvo.c.anexo = r.anexo; toast('Arquivo anexado'); desenharCalendario(); }
  catch(err){ falha(err); }
  celulaPdf(alvo.td, alvo.c);
};


/* ---------- calendário geral (todas as empresas) ---------- */
st.agMes = mesAtual(); st.agenda = null; st.agOcultas = new Set();
async function carregarAgenda(){
  const pedido = st.agMes;
  try{ const a = await api('agenda?mes='+pedido); if(pedido!==st.agMes) return; st.agenda = a; }
  catch(e){ falha(e); }
  desenharAgenda();
}
function itensAgenda(){
  const a = st.agenda; if(!a) return [];
  const E = Object.fromEntries(a.empresas.map(e=>[e.id, e]));
  const marca = (x, e) => ({ ...x, empresa:e.nome, cor:corDe(e), eid:e.id });
  const out = [];
  a.contas.forEach(c=>{ const e=E[c.e]; if(e) out.push(marca(c, e)); });
  a.parcelas.forEach(p=>{ const e=E[p.e]; if(e) out.push(marca(p, e)); });
  const porEmp = {};
  a.repasses.forEach(r=>{ (porEmp[r.e] = porEmp[r.e] || []).push({ f:r.f, v:r.v, s:r.s, ok:false, x:false }); });
  for(const [id, itens] of Object.entries(porEmp)){ const e=E[id]; if(!e) continue;
    repassesNoCalendario({ prazo:e.prazo, itens }, a.mes).forEach(x=>out.push(marca({ ...x, id:x.id+'-'+id }, e))); }
  return out;
}
function desenharAgenda(){
  const box = $('calGeral'); if(!box) return;
  if(!st.agenda){ box.innerHTML=''; return; }
  const todos = itensAgenda(), vis = todos.filter(x=>!st.agOcultas.has(x.eid));
  const tot = {}; todos.forEach(x=>{ tot[x.eid] = (tot[x.eid]||0) + x.valor; });
  const comItens = st.agenda.empresas.filter(e=>tot[e.id]);
  const legenda = comItens.length ? `<div class="calleg">${comItens.map(e=>`<button type="button" class="chip${st.agOcultas.has(e.id)?' off':''}" data-emp="${esc(e.id)}" title="Mostrar/esconder ${esc(e.nome)}"><i style="background:${corDe(e)}"></i>${esc(e.nome)}<b>${curto(tot[e.id])}</b></button>`).join('')}</div>` : '';
  box.innerHTML = `<div class="sec2"><h2>Calendário geral</h2><span>pagamentos de todas as empresas: contas, parcelas de contratos e repasses · clique no dia para ver os detalhes e os PDFs</span></div>`
    + calendarioHTML(vis, st.agenda.mes, { geral:true, legenda });
  CAL_ITENS = vis;
}
$('calGeral').addEventListener('click', e=>{
  const n = e.target.closest('[data-cal]');
  if(n){ const d=+n.dataset.cal; st.agMes = d===0 ? mesAtual() : mesMais(st.agMes, d); carregarAgenda(); return; }
  const c = e.target.closest('[data-emp]');
  if(c){ const id=c.dataset.emp; st.agOcultas.has(id) ? st.agOcultas.delete(id) : st.agOcultas.add(id); desenharAgenda(); }
});

// tema claro/escuro: os gráficos são redesenhados com as cores do tema
window.addEventListener('temamudou', ()=>{ try{ st.rendered=null; redesenhar(); }catch(e){} });

// importar a planilha de controle de pagamentos (uma aba por mês: FAVORECIDO/FORNECEDOR · VALOR · DATA DE VENCIMENTO · STATUS)
$('bImpCtrl').onclick = () => $('ctrlFile').click();
$('ctrlFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value=''; if(!f || !st.emp) return;
  try{
    await carregarXLSX();
    const wb = XLSX.read(await f.arrayBuffer(), {type:'array', cellDates:false});
    const itens = [], abas = [];
    for(const nome of wb.SheetNames){
      const g = XLSX.utils.sheet_to_json(corrigirRef(wb.Sheets[nome]), {header:1, raw:true, defval:null});
      const hi = g.findIndex(r=>r && r.some(x=>/favorecido|fornecedor|recebedor/i.test(String(x||''))) && r.some(x=>/valor/i.test(String(x||''))));
      if(hi<0) continue;
      const H = g[hi].map(x=>norm(String(x||''))), iN = H.findIndex(h=>/favorecido|fornecedor|recebedor/.test(h)), iV = H.findIndex(h=>h.startsWith('valor')), iD = H.findIndex(h=>/vencimento|data/.test(h)), iS = H.findIndex(h=>h.startsWith('status'));
      if(iN<0 || iV<0 || iD<0) continue;
      let n = 0;
      for(const r of g.slice(hi+1)){ if(!r) continue;
        const nomeR = String(r[iN]||'').trim(), v = typeof r[iV]==='number' ? r[iV] : lerValor(String(r[iV]||'').replace(/R\$\s*/,'').trim());
        const d = typeof r[iD]==='number' ? new Date(Date.UTC(1899,11,30)+r[iD]*864e5).toISOString().slice(0,10) : lerData(String(r[iD]||'').trim());
        if(!nomeR || isNaN(v) || !d) continue;
        const stt = iS>=0 ? norm(String(r[iS]||'')) : '', pago = /\bpag[oa]s?\b|quitad|liquidad/.test(stt), inc = pago || /inclu|agend/.test(stt);
        itens.push({ recebedor:nomeR.slice(0,120), valor:Math.round(v*100)/100, vencimento:d, incluido:inc, pago }); n++; }
      if(n) abas.push(`${nome} (${n})`);
    }
    const ja = new Set(st.contas.map(c=>chaveNome(c.recebedor)+'|'+c.valor.toFixed(2)+'|'+c.vencimento));
    const novos = itens.filter(i=>!ja.has(chaveNome(i.recebedor)+'|'+i.valor.toFixed(2)+'|'+i.vencimento));
    if(!itens.length) return toast('Não achei abas com FAVORECIDO/FORNECEDOR, VALOR e DATA DE VENCIMENTO.');
    if(!await confirmar('Importar a planilha de controle?', `${itens.length} conta(s) em ${abas.length} aba(s): ${abas.join(', ')}. ${novos.length} são novas; ${itens.length-novos.length} já estão no site e não duplicam.`, 'Importar')) return;
    for(let i=0;i<novos.length;i+=1000){ const r=await api('contas',{method:'POST', body:{empresaId:st.emp.id, itens:novos.slice(i,i+1000)}}); st.contas.push(...r); }
    desenharContas(); desenharCalendario(); toast(`${novos.length} conta(s) importada(s)`);
  }catch(err){ falha(err); }
};

// exportar zip: os PDFs anexados às contas do mês da aba, cada um com o nome do lançamento; o zip leva o nome do mês (ex.: DEZEMBRO)
function carregarJSZip(){
  if(window.JSZip) return Promise.resolve();
  return new Promise((ok, erro)=>{ const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js'; s.onload = ok; s.onerror = () => erro(new Error('Não consegui carregar o gerador de zip. Recarregue a página.')); document.head.append(s); });
}
const MESES_EXT = ['JANEIRO','FEVEREIRO','MARÇO','ABRIL','MAIO','JUNHO','JULHO','AGOSTO','SETEMBRO','OUTUBRO','NOVEMBRO','DEZEMBRO'];
const nomeArquivo = t => String(t||'').replace(/[\\/:*?"<>|\u0000-\u001f]+/g,' ').replace(/\s+/g,' ').trim().slice(0,100) || 'conta';
$('bZipPdf').onclick = async () => {
  if(!st.emp) return;
  const mes = st.cMes || mesAtual(), lista = st.contas.filter(c=>c.vencimento.startsWith(mes) && c.anexo);
  const nomeZip = MESES_EXT[+mes.slice(5)-1];
  if(!lista.length) return toast(`Nenhuma conta de ${nomeMesC(mes)} tem arquivo anexado.`);
  const b = $('bZipPdf'); b.disabled = true; b.textContent = 'Gerando zip…'; toast('Gerando o zip…');
  try{
    await carregarJSZip();
    const zip = new JSZip(), usados = new Map(), falhas = [];
    for(const c of lista){
      try{
        const r = await fetch(ANEXO_URL(c.id), { credentials:'same-origin' }); if(!r.ok) throw new Error(r.status);
        let base = nomeArquivo(c.recebedor); const k = base.toLowerCase(), n = (usados.get(k)||0) + 1; usados.set(k, n);
        if(n > 1) base += ` (${n})`;                       // dois lançamentos com o mesmo nome
        zip.file(base + '.' + extAnexo(c), await r.arrayBuffer());
      }catch(e){ falhas.push(c.recebedor); }
    }
    const blob = await zip.generateAsync({ type:'blob' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nomeZip + '.zip'; document.body.append(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href), 5000);
    toast(`${nomeZip}.zip: ${lista.length - falhas.length} arquivo(s)` + (falhas.length ? ` · não consegui baixar: ${falhas.join(', ')}` : ''));
  }catch(err){ falha(err); }
  b.disabled = false; b.innerHTML = 'Exportar zip<small>todos os arquivos do mês</small>';
};

/* ---------- contas a pagar: sub-aba "Pasta" (cada PDF = uma conta; nome BENEFICIARIO_VALOR_DD_MM_AAAA) ---------- */
const valorNome = v => (Math.round(v*100)/100).toFixed(2).replace('.', ',');
const nomePadrao = c => `${String(c.recebedor).replace(/[_\\/:*?"<>|]+/g,' ').replace(/\s+/g,' ').trim().toUpperCase()}_${valorNome(c.valor)}_${c.vencimento.slice(8)}_${c.vencimento.slice(5,7)}_${c.vencimento.slice(0,4)}`;
function lerNomePadrao(arq){
  const base = String(arq).replace(/\.(pdf|png|jpe?g|webp|gif|heic)$/i,'').trim(), p = base.split('_').map(x=>x.trim());
  if(p.length < 5) return null;
  const [dd, mm, aa] = p.slice(-3), valor = lerValor(p[p.length-4]), benef = p.slice(0,-4).join(' ').trim();
  const iso = /^\d{4}$/.test(aa) && /^\d{1,2}$/.test(mm) && /^\d{1,2}$/.test(dd) ? `${aa}-${mm.padStart(2,'0')}-${dd.padStart(2,'0')}` : null;
  const ok = iso && !isNaN(new Date(iso+'T12:00:00Z')) && new Date(iso+'T12:00:00Z').toISOString().slice(0,10)===iso;
  if(!ok || isNaN(valor) || !benef) return null;
  return { recebedor:benef.slice(0,120), valor, vencimento:iso };
}
st.cVista = 'planilha';
$('cSub').addEventListener('click', e=>{ const b = e.target.closest('[data-v]'); if(!b) return; st.cVista = b.dataset.v;
  [...$('cSub').children].forEach(x=>x.classList.toggle('on', x===b)); $('cPasta').hidden = st.cVista!=='pasta';
  document.querySelector('#contasBox .cgrid').hidden = st.cVista==='pasta'; desenharPasta(); });
function desenharPasta(){
  const g = $('cPastaG'); if(!g || st.cVista!=='pasta') return;
  const mes = st.cMes || mesAtual(), doMes = st.contas.filter(c=>c.vencimento.startsWith(mes)).sort((a,b)=>a.vencimento.localeCompare(b.vencimento)||a.recebedor.localeCompare(b.recebedor));
  const com = doMes.filter(c=>c.anexo), sem = doMes.filter(c=>!c.anexo);
  $('cPastaInfo').textContent = `${nomeMesC(mes)} · ${com.length} arquivo(s)${sem.length ? ` · ${sem.length} conta(s) sem arquivo` : ''}`;
  const icone = c => extAnexo(c)==='pdf' || !c.anexo ? ic : ic.replace('#d93025','#1a73e8').replace('>PDF<','>'+extAnexo(c).toUpperCase()+'<');
  const ic = '<svg viewBox="0 0 40 48" class="pdfic"><path d="M4 2h22l10 10v32a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="var(--card)" stroke="currentColor" stroke-width="2"/><path d="M26 2v10h10" fill="none" stroke="currentColor" stroke-width="2"/><rect x="6" y="28" width="22" height="11" rx="2" fill="#d93025"/><text x="17" y="36.5" font-size="7.5" font-weight="700" fill="#fff" text-anchor="middle" font-family="sans-serif">PDF</text></svg>';
  g.innerHTML = (com.length || sem.length ? '' : '<div class="cvazio">Pasta vazia. Arraste os PDFs ou imagens aqui.</div>')
    + com.map(c=>`<a class="arq" href="${ANEXO_URL(c.id)}" target="_blank" rel="noopener" title="${esc(nomePadrao(c))}.${extAnexo(c)}\n${esc(c.recebedor)} · ${brl(c.valor)} · ${dataBRc(c.vencimento)}${c.pago?' · paga':''}">${icone(c)}<span>${esc(nomePadrao(c))}.${extAnexo(c)}</span>${c.pago?'<i class="arqpg">paga</i>':''}</a>`).join('')
    + sem.map(c=>`<button type="button" class="arq vazio" data-sem="${c.id}" title="Anexar o arquivo desta conta">${ic}<span>${esc(nomePadrao(c))}</span><i>sem arquivo · clique para anexar</i></button>`).join('');
  g.querySelectorAll('[data-sem]').forEach(b=>b.onclick=()=>{ const c = st.contas.find(x=>x.id===b.dataset.sem); if(!c) return;
    pdfConta = { c, td: document.createElement('td') }; $('pdfFile').click(); });
}
// o anexo pela pasta (contas sem PDF) também atualiza a pasta
$('pdfFile').addEventListener('change', ()=>setTimeout(()=>{ if(st.cVista==='pasta') setTimeout(desenharPasta, 1500); }, 0));
async function subirNaPasta(files){
  if(!st.emp || !files.length) return;
  const ruins = [], feitos = []; let ultimoMes = null;
  for(const f of files){
    if(!/\.(pdf|png|jpe?g|webp|gif|heic)$/i.test(f.name) && !/^image\/|application\/pdf/.test(f.type)){ ruins.push(`${f.name} (não é PDF nem imagem)`); continue; }
    const d = lerNomePadrao(f.name); if(!d){ ruins.push(`${f.name} (nome fora do padrão)`); continue; }
    try{
      // conta igual já lançada sem PDF: só anexa
      let c = st.contas.find(x=>!x.anexo && x.vencimento===d.vencimento && Math.abs(x.valor-d.valor)<0.005 && chaveNome(x.recebedor)===chaveNome(d.recebedor));
      if(!c){ const r = await api('contas',{method:'POST', body:{empresaId:st.emp.id, itens:[d]}}); c = r[0]; st.contas.push(c); }
      const a = await api('anexos?conta='+c.id, {method:'POST', body: await prepararAnexo(f)}); c.anexo = a.anexo;
      feitos.push(c); ultimoMes = d.vencimento.slice(0,7);
    }catch(err){ ruins.push(`${f.name} (${err.message})`); }
  }
  if(ultimoMes && !feitos.some(c=>c.vencimento.startsWith(st.cMes))) st.cMes = ultimoMes;
  desenharContas(); desenharCalendario();
  if(ruins.length) await confirmar(`${feitos.length} arquivo(s) na pasta · ${ruins.length} não entraram`, ruins.join('\n') + '\n\nO nome precisa ser BENEFICIARIO_VALOR_DD_MM_AAAA, ex.: COVELI_219,84_01_12_2026.pdf (ou .jpg / .png)', 'Ok');
  else toast(`${feitos.length} arquivo(s) na pasta e em Contas a pagar`);
}
$('bPastaAdd').onclick = () => $('pastaFile').click();
$('pastaFile').onchange = e => { const fs = [...e.target.files]; e.target.value=''; subirNaPasta(fs); };
['dragover','dragenter'].forEach(t=>$('cPasta').addEventListener(t, e=>{ e.preventDefault(); e.stopPropagation(); $('cPasta').classList.add('over'); }));
['dragleave','drop'].forEach(t=>$('cPasta').addEventListener(t, e=>{ e.preventDefault(); e.stopPropagation(); if(t==='drop' || !$('cPasta').contains(e.relatedTarget)) $('cPasta').classList.remove('over'); }));
$('cPasta').addEventListener('drop', e=>subirNaPasta([...e.dataTransfer.files]));


