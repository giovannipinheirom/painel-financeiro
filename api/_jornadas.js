// Chamado por /api/agenda?jornadas=1 (o plano Hobby da Vercel aceita no máximo 12 funções).
// Cronômetro de jornada. Quem usa: o consultor (sessão normal) ou alguém da equipe (login próprio,
// que só serve para o cronômetro — o resto da API continua exigindo a sessão do consultor).
//
// acao=eu      GET   quem está logado
// acao=login   POST  {usuario, senha}          entra (equipe)
// acao=sair    POST                           sai (equipe)
// (sem acao)   GET   [&pessoa=id]               histórico (equipe: o próprio; consultor: o seu ou o de alguém)
//              POST  {dia, entrada, almoco_ms, trabalhado_ms, concluido, eventos}
//              DELETE &dia=AAAA-MM-DD [&pessoa=id]   (só o consultor)
// acao=equipe  (consultor ou administrador da equipe) GET lista · POST {nome, usuario, senha} cria · POST {id, senha} troca a senha · DELETE &id= remove
import { db, ehAdmin, corpo, HttpError, novoId, hashSenha, confereSenha, texto,
         abrirSessaoEquipe, fecharSessaoEquipe, idSessaoEquipe, confereSessaoEquipe, ehSenhaDoConsultor } from './_lib.js';

const DIA_OK = /^\d{4}-\d{2}-\d{2}$/;
const USU_OK = /^[a-z0-9._@+-]{3,80}$/; // normalmente o e-mail
const CONSULTOR = 'consultor';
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
async function quem(req, sql) {
  if (ehAdmin(req)) return { admin: true, id: CONSULTOR, nome: 'Consultor' };
  const id = idSessaoEquipe(req);
  if (!id) return null;
  const [p] = await sql`select id, nome, senha_hash, admin from equipe where id = ${id}`;
  return p && confereSessaoEquipe(req, p.senha_hash) ? { id: p.id, nome: p.nome, ...(p.admin ? { admin: true } : {}) } : null;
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
      const pessoas = await sql`select id, nome, usuario, departamento, admin from equipe order by admin, lower(departamento), lower(nome)`;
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

  // histórico: a equipe só vê e mexe no próprio; o consultor pode escolher a pessoa
  const pessoa = eu.admin && req.query.pessoa ? String(req.query.pessoa) : eu.id;
  if (req.method === 'GET') {
    const dias = await sql`select to_char(dia, 'YYYY-MM-DD') as dia, entrada, almoco_ms::float8 as almoco_ms, trabalhado_ms::float8 as trabalhado_ms, concluido, eventos
                             from jornadas where pessoa = ${pessoa} order by dia desc limit 90`;
    return res.json({ dias });
  }
  if (req.method === 'POST') {
    const b = corpo(req);
    if (!DIA_OK.test(b.dia || '')) throw new HttpError(400, 'Dia inválido.');
    const entrada = b.entrada && !isNaN(new Date(b.entrada)) ? new Date(b.entrada) : null;
    const eventos = Array.isArray(b.eventos) ? b.eventos.slice(0, 50).map(x => String(x).slice(0, 80)) : [];
    await sql`insert into jornadas (pessoa, dia, entrada, almoco_ms, trabalhado_ms, concluido, eventos)
              values (${eu.id}, ${b.dia}, ${entrada}, ${ms(b.almoco_ms)}, ${ms(b.trabalhado_ms)}, ${!!b.concluido}, ${sql.json(eventos)})
              on conflict (pessoa, dia) do update set entrada = excluded.entrada, almoco_ms = excluded.almoco_ms, trabalhado_ms = excluded.trabalhado_ms,
                concluido = excluded.concluido, eventos = excluded.eventos, atualizado_em = now()`;
    return res.json({ ok: true });
  }
  if (req.method === 'DELETE') {
    if (!eu.admin) throw new HttpError(403, 'Só administradores apagam dias do histórico.');
    if (!DIA_OK.test(req.query.dia || '')) throw new HttpError(400, 'Dia inválido.');
    await sql`delete from jornadas where pessoa = ${pessoa} and dia = ${req.query.dia}`;
    return res.json({ ok: true });
  }
  throw new HttpError(405, 'Método não permitido.');
}
