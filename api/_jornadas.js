// Chamado por /api/agenda?jornadas=1 (o plano Hobby da Vercel aceita no máximo 12 funções).
// Cronômetro de jornada. Quem usa: o consultor (sessão normal) ou alguém da equipe (login próprio,
// que só serve para o cronômetro — o resto da API continua exigindo a sessão do consultor).
//
// acao=eu      GET   quem está logado
// acao=login   POST  {usuario, senha}          entra (equipe)
// acao=sair    POST                           sai (equipe)
// (sem acao)   GET   [&pessoa=id] [&mes=AAAA-MM]  histórico (equipe: o próprio; admin: o de qualquer um)
//              POST  {dia, entrada, saida, almoco_ms, trabalhado_ms, concluido, eventos, estado:{alm:[[ini,fim]], almIni}}
// acao=aovivo  GET   &dia=AAAA-MM-DD  (admin) o dia de cada pessoa da equipe, para o painel ao vivo
//              DELETE &dia=AAAA-MM-DD [&pessoa=id]   (só o consultor)
// acao=equipe  (consultor ou administrador da equipe) GET lista · POST {nome, usuario, senha} cria · POST {id, senha} troca a senha · DELETE &id= remove
import { db, ehAdmin, corpo, HttpError, novoId, hashSenha, confereSenha, texto,
         abrirSessaoEquipe, fecharSessaoEquipe, idSessaoEquipe, confereSessaoEquipe, ehSenhaDoConsultor } from './_lib.js';

const DIA_OK = /^\d{4}-\d{2}-\d{2}$/;
const USU_OK = /^[a-z0-9._@+-]{3,80}$/; // normalmente o e-mail
const CONSULTOR = 'consultor';
// Equipe inicial (só hash da senha). Entra uma única vez, quando a tabela da equipe ainda está vazia:
// quem for removido depois pelo /admin não volta.
const EQUIPE_INICIAL = [
  ['5p9vcggrys46', 'galmeida', 'galmeida@inovacomvalor.com.br', 's1$RAnv64WyeKngowH7G0kh8A$tgesvvc2ytT-QsdpxPUPDeTv06b7ltLQH_Zci6tl1SQ', false],
  ['5r2uixzyeawx', 'd.silva', 'd.silva@inovacomvalor.com.br', 's1$jcwPUFxFDkLBhvm4mINMyw$5Pv4vUk9O0_Zn3ssXLV3ShzJ5Lk33q-uJx9H9xXfh-E', false],
  ['ng2c7ivs3cf2', 'mfsantos', 'mfsantos@inovacomvalor.com.br', 's1$Hfzgqsk7ulcPAby8Uz6Ejg$6ok8DVqWtHao-mDl05wCHgu7C6IM7uckfCVuUcKj_tw', false],
  ['m9j8dn6w7vzr', 'rony', 'rony@inovacomvalor.com.br', 's1$x8TOEy9-IfqWttKoE3_nnw$ntEo23ueYpayLNb5vp9xn0YFKyMFT_QFfRrcNavkvHM', false],
  ['xzkrx74htc7t', 'mluzia', 'mluzia@inovacomvalor.com.br', 's1$hQEFgqZ7H6u7eYniuAR6Ng$khzMx_GNl2yJNVldrwfEN-AUNb0rrjqwIm5gN600Fng', false],
  ['ms6rrnzyuy3t', 'd.sousa', 'd.sousa@inovacomvalor.com.br', 's1$HRmjJnca4QJ1kPXyk6Nypw$aVFihj18ttVBVFHgrqpxxljS-9s7C-_mT3iqkdWQp2Q', false],
  ['5tsvu5atmh6t', 'lfreitas', 'lfreitas@inovacomvalor.com.br', 's1$A-kaSP1LQP5I_d0Kz7Zg2Q$UnxnU29FCaRaxbKt8UvaesM-LKV5hOrIA1gfz3s30OY', false],
  ['vpef67j72fn8', 'giovanni.pinheirome', 'giovanni.pinheirome@gmail.com', 's1$oeXziLwgBghxsA74idSnvw$7Hwxf_q7s-E8e7P3Iy7LiAReHfhZ9B3qTbU7WhV5cOQ', true],
  ['kzkv6esmr53t', 'lmarcon', 'lmarcon@inovacomvalor.com.br', 's1$Jg3-lsCWLWH8ZLnsQ-r39Q$t9tA4bwBcQOR5aVJQSysG4601A59A0sKlbOQF8g7POg', true],
];
let tabelas = null;
async function banco() {
  const sql = await db();
  if (!tabelas) tabelas = (async () => {
    await sql`create table if not exists jornadas (
      dia date primary key,
      entrada timestamptz,
      almoco_ms bigint not null default 0,
      trabalhado_ms bigint not null default 0,
      concluido boolean not null default false,
      eventos jsonb not null default '[]',
      atualizado_em timestamptz not null default now()
    )`;
    // cada pessoa tem o seu histórico; os dias já gravados ficam com o consultor
    await sql`alter table jornadas add column if not exists pessoa text not null default 'consultor'`;
    await sql`alter table jornadas add column if not exists saida timestamptz`;
    // horários exatos dos almoços (o painel ao vivo e o relatório de pontos usam)
    await sql`alter table jornadas add column if not exists estado jsonb`;
    await sql`alter table jornadas drop constraint if exists jornadas_pkey`;
    await sql`create unique index if not exists jornadas_pessoa_dia on jornadas (pessoa, dia)`;
    await sql`create table if not exists equipe (
      id text primary key,
      nome text not null,
      usuario text not null unique,
      senha_hash text not null,
      criado_em timestamptz not null default now()
    )`;
    // administradores do cronômetro (rota /admin): veem e gerenciam a equipe; não têm acesso ao financeiro/fiscal
    await sql`alter table equipe add column if not exists admin boolean not null default false`;
    await sql`alter table equipe add column if not exists departamento text`;
    const [{ n }] = await sql`select count(*)::int as n from equipe`;
    if (!n) await sql`insert into equipe ${sql(EQUIPE_INICIAL.map(([id, nome, usuario, senha_hash, admin]) => ({ id, nome, usuario, senha_hash, admin })))} on conflict do nothing`;
    // ajustes pontuais pedidos pelo responsável: cada um roda uma única vez (fica marcado na tabela)
    await sql`create table if not exists equipe_ajustes (nome text primary key, feito_em timestamptz not null default now())`;
    const [novo] = await sql`insert into equipe_ajustes (nome) values ('senha-lmarcon-2026-12') on conflict do nothing returning nome`;
    if (novo) {   // lmarcon: administrador do cronômetro com a senha In@va2027@ (cria o acesso se não existir)
      const [id, nome, usuario, senha_hash] = EQUIPE_INICIAL.find(x => x[2] === 'lmarcon@inovacomvalor.com.br');
      try{ await sql`insert into equipe (id, nome, usuario, senha_hash, admin) values (${id}, ${nome}, ${usuario}, ${senha_hash}, true)
                     on conflict (usuario) do update set senha_hash = excluded.senha_hash, admin = true`; }
      catch(e){ await sql`delete from equipe_ajustes where nome = 'senha-lmarcon-2026-12'`; console.error('ajuste lmarcon', e); }
    }
  })().catch(e => { tabelas = null; throw e; });
  await tabelas;
  return sql;
}
const ms = v => Math.max(0, Math.min(864e5, Math.round(Number(v) || 0)));
const espera = () => new Promise(r => setTimeout(r, 800)); // atrasa tentativas de adivinhar a senha

function validarSenha(senha) {
  if (String(senha || '').length < 6) throw new HttpError(400, 'A senha precisa ter pelo menos 6 caracteres.');
  if (ehSenhaDoConsultor(senha)) throw new HttpError(400, 'Use uma senha diferente da senha do painel do consultor.');
}

// quem está logado: { admin:true, id:'consultor' } ou { id, nome } da equipe, ou null
// O login da equipe vem primeiro: num computador com o painel financeiro aberto, quem entra no cronômetro
// é a pessoa da equipe, não o consultor.
async function quem(req, sql) {
  const id = idSessaoEquipe(req);
  if (id) {
    const [p] = await sql`select id, nome, senha_hash, admin from equipe where id = ${id}`;
    if (p && confereSessaoEquipe(req, p.senha_hash)) return { id: p.id, nome: p.nome, ...(p.admin ? { admin: true } : {}) };
  }
  return ehAdmin(req) ? { admin: true, id: CONSULTOR, nome: 'Consultor' } : null;
}

export async function jornadas(req, res) {
  const sql = await banco();
  const acao = req.query.acao || '';

  if (acao === 'login') {
    if (req.method !== 'POST') throw new HttpError(405, 'Método não permitido.');
    const b = corpo(req);
    const usuario = texto(b.usuario, 80).toLowerCase();
    const [p] = usuario ? await sql`select id, nome, senha_hash, admin from equipe where usuario = ${usuario}` : [];
    if (!p || !confereSenha(b.senha, p.senha_hash)) { await espera(); throw new HttpError(401, 'Usuário ou senha incorretos.'); }
    abrirSessaoEquipe(req, res, p.id, p.senha_hash);
    return res.json({ id: p.id, nome: p.nome, admin: p.admin });
  }
  if (acao === 'sair') { fecharSessaoEquipe(req, res); return res.json({ ok: true }); }

  const eu = await quem(req, sql);
  if (acao === 'eu') return res.json({ eu });
  if (!eu) throw new HttpError(401, 'Faça login para continuar.');

  if (acao === 'equipe') {
    if (!eu.admin) throw new HttpError(403, 'Só administradores gerenciam a equipe.');
    if (req.method === 'GET') {
      const pessoas = await sql`select id, nome, usuario, departamento, admin, criado_em from equipe order by admin, lower(departamento), lower(nome)`;
      return res.json({ pessoas });
    }
    if (req.method === 'POST') {
      const b = corpo(req);
      validarSenha(b.senha);
      if (b.id) {
        const r = await sql`update equipe set senha_hash = ${hashSenha(b.senha)} where id = ${String(b.id)}`;
        if (!r.count) throw new HttpError(404, 'Pessoa não encontrada.');
        return res.json({ ok: true });
      }
      const nome = texto(b.nome, 80), usuario = texto(b.usuario, 80).toLowerCase(), departamento = texto(b.departamento, 60) || null;
      if (!nome) throw new HttpError(400, 'Informe o nome.');
      if (!USU_OK.test(usuario)) throw new HttpError(400, 'Usuário inválido: use o e-mail da pessoa.');
      const [ja] = await sql`select 1 from equipe where usuario = ${usuario}`;
      if (ja) throw new HttpError(409, 'Esse usuário já existe.');
      const id = novoId();
      await sql`insert into equipe (id, nome, usuario, senha_hash, departamento) values (${id}, ${nome}, ${usuario}, ${hashSenha(b.senha)}, ${departamento})`;
      return res.json({ id });
    }
    if (req.method === 'DELETE') {
      const id = String(req.query.id || '');
      if (id === eu.id) throw new HttpError(400, 'Você não pode remover o seu próprio login.');
      await sql`delete from jornadas where pessoa = ${id}`;
      await sql`delete from equipe where id = ${id}`;
      return res.json({ ok: true });
    }
    throw new HttpError(405, 'Método não permitido.');
  }

  if (acao === 'aovivo') {
    if (!eu.admin) throw new HttpError(403, 'Só administradores.');
    const dia = DIA_OK.test(req.query.dia || '') ? req.query.dia : new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
    const pessoas = await sql`select e.id, e.nome, e.admin, j.entrada, j.saida, j.almoco_ms::float8 as almoco_ms, j.trabalhado_ms::float8 as trabalhado_ms, j.estado, j.atualizado_em
                                from equipe e left join jornadas j on j.pessoa = e.id and j.dia = ${dia}
                               order by e.admin, lower(e.nome)`;
    return res.json({ dia, agora: Date.now(), pessoas });
  }

  // histórico: a equipe só vê e mexe no próprio; o consultor pode escolher a pessoa
  const pessoa = eu.admin && req.query.pessoa ? String(req.query.pessoa) : eu.id;
  if (req.method === 'GET') {
    const mes = /^\d{4}-(0[1-9]|1[0-2])$/.test(req.query.mes || '') ? req.query.mes + '-01' : null;
    const dias = mes
      ? await sql`select to_char(dia, 'YYYY-MM-DD') as dia, entrada, saida, almoco_ms::float8 as almoco_ms, trabalhado_ms::float8 as trabalhado_ms, concluido, eventos, estado
                    from jornadas where pessoa = ${pessoa} and entrada is not null and dia >= ${mes}::date and dia < (${mes}::date + interval '1 month') order by dia`
      : await sql`select to_char(dia, 'YYYY-MM-DD') as dia, entrada, saida, almoco_ms::float8 as almoco_ms, trabalhado_ms::float8 as trabalhado_ms, concluido, eventos, estado
                    from jornadas where pessoa = ${pessoa} order by dia desc limit 90`;
    return res.json({ dias });
  }
  if (req.method === 'POST') {
    const b = corpo(req);
    if (!DIA_OK.test(b.dia || '')) throw new HttpError(400, 'Dia inválido.');
    const quando = v => v && !isNaN(new Date(v)) ? new Date(v) : null;
    const entrada = quando(b.entrada), saida = quando(b.saida);
    const eventos = Array.isArray(b.eventos) ? b.eventos.slice(0, 50).map(x => String(x).slice(0, 80)) : [];
    const num = v => Number.isFinite(+v) && +v > 0 ? Math.round(+v) : null;
    // versões antigas da página não mandam o estado: fica null (o painel ao vivo calcula de forma aproximada)
    const e = b.estado && typeof b.estado === 'object' ? b.estado : null;
    const estado = e && {
      alm: (Array.isArray(e.alm) ? e.alm : []).slice(0, 20).map(p => Array.isArray(p) ? [num(p[0]), num(p[1])] : null).filter(p => p && p[0] && p[1]),
      almIni: num(e.almIni),
      upd: num(e.upd),   // quando a pessoa mexeu por último (relógio do aparelho): o aparelho com a mudança mais nova vence
    };
    // um aparelho desatualizado (ou uma página antiga, sem estado) não sobrescreve uma mudança mais nova:
    // só grava se a hora da mudança enviada não for anterior à da gravada
    const r = await sql`insert into jornadas (pessoa, dia, entrada, saida, almoco_ms, trabalhado_ms, concluido, eventos, estado)
              values (${eu.id}, ${b.dia}, ${entrada}, ${saida}, ${ms(b.almoco_ms)}, ${ms(b.trabalhado_ms)}, ${!!b.concluido}, ${sql.json(eventos)}, ${estado ? sql.json(estado) : null})
              on conflict (pessoa, dia) do update set entrada = excluded.entrada, saida = excluded.saida, almoco_ms = excluded.almoco_ms, trabalhado_ms = excluded.trabalhado_ms,
                concluido = excluded.concluido, eventos = excluded.eventos, estado = excluded.estado, atualizado_em = now()
              where coalesce((jornadas.estado->>'upd')::bigint, 0) <= coalesce((excluded.estado->>'upd')::bigint, 0)
                and (jornadas.saida is null or excluded.saida is not null or excluded.estado->>'upd' is not null)`;
    return res.json({ ok: true, aplicado: r.count > 0 });
  }
  if (req.method === 'DELETE') {
    if (!DIA_OK.test(req.query.dia || '')) throw new HttpError(400, 'Dia inválido.');
    // a própria pessoa pode apagar o dia de hoje (botão Zerar, que vale em todos os aparelhos); os outros dias, só administradores
    const perto = [-1, 0, 1].map(k => new Date(Date.now() - 3 * 3600e3 + k * 864e5).toISOString().slice(0, 10));
    if (!eu.admin && !(pessoa === eu.id && perto.includes(req.query.dia))) throw new HttpError(403, 'Só administradores apagam dias do histórico.');
    await sql`delete from jornadas where pessoa = ${pessoa} and dia = ${req.query.dia}`;
    return res.json({ ok: true });
  }
  throw new HttpError(405, 'Método não permitido.');
}
