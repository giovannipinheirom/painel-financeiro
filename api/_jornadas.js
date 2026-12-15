// Chamado por /api/agenda?jornadas=1 (o plano Hobby da Vercel aceita no máximo 12 funções).
// Histórico do cronômetro de jornada (só o consultor).
// GET            últimos 90 dias
// POST {dia, entrada, almoco_ms, trabalhado_ms, concluido, eventos}   grava/atualiza o dia
// DELETE ?dia=AAAA-MM-DD   apaga o dia
import { db, exigirAdmin, corpo, HttpError } from './_lib.js';

const DIA_OK = /^\d{4}-\d{2}-\d{2}$/;
let tabela = null;
async function banco() {
  const sql = await db();
  if (!tabela) tabela = sql`create table if not exists jornadas (
      dia date primary key,
      entrada timestamptz,
      almoco_ms bigint not null default 0,
      trabalhado_ms bigint not null default 0,
      concluido boolean not null default false,
      eventos jsonb not null default '[]',
      atualizado_em timestamptz not null default now()
    )`.catch(e => { tabela = null; throw e; });
  await tabela;
  return sql;
}
const ms = v => Math.max(0, Math.min(864e5, Math.round(Number(v) || 0)));

export async function jornadas(req, res) {
  exigirAdmin(req);
  const sql = await banco();
  if (req.method === 'GET') {
    const dias = await sql`select to_char(dia, 'YYYY-MM-DD') as dia, entrada, almoco_ms::float8 as almoco_ms, trabalhado_ms::float8 as trabalhado_ms, concluido, eventos
                             from jornadas order by dia desc limit 90`;
    return res.json({ dias });
  }
  if (req.method === 'POST') {
    const b = corpo(req);
    if (!DIA_OK.test(b.dia || '')) throw new HttpError(400, 'Dia inválido.');
    const entrada = b.entrada && !isNaN(new Date(b.entrada)) ? new Date(b.entrada) : null;
    const eventos = Array.isArray(b.eventos) ? b.eventos.slice(0, 50).map(x => String(x).slice(0, 80)) : [];
    await sql`insert into jornadas (dia, entrada, almoco_ms, trabalhado_ms, concluido, eventos)
              values (${b.dia}, ${entrada}, ${ms(b.almoco_ms)}, ${ms(b.trabalhado_ms)}, ${!!b.concluido}, ${sql.json(eventos)})
              on conflict (dia) do update set entrada = excluded.entrada, almoco_ms = excluded.almoco_ms, trabalhado_ms = excluded.trabalhado_ms,
                concluido = excluded.concluido, eventos = excluded.eventos, atualizado_em = now()`;
    return res.json({ ok: true });
  }
  if (req.method === 'DELETE') {
    if (!DIA_OK.test(req.query.dia || '')) throw new HttpError(400, 'Dia inválido.');
    await sql`delete from jornadas where dia = ${req.query.dia}`;
    return res.json({ ok: true });
  }
  throw new HttpError(405, 'Método não permitido.');
}
