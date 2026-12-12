import { readFile } from 'node:fs/promises'
import postgres from 'postgres'

const tokens = [
  ['eth', '0xaa95f26e30001251fb905d264aa7b00ee9df6c18'],
  ['base', '0xef73611f98da6e57e0776317957af61b59e09ed7'],
  ['solana', '2nnrviYJRLcf2bXAxpKTRXzccoDbwaP4vzuGUG75Jo45'],
]
let client
let schema

async function database() {
  const url = process.env.HOLDER_DATABASE_URL
  if (!url) return null
  client ??= postgres(url, { max: 1, connect_timeout: 5, idle_timeout: 20 })
  schema ??= client`create table if not exists kendu_holder_snapshots (
    day date primary key, eth integer not null, base integer not null, sol integer not null
  )`.catch(error => { schema = null; throw error })
  await schema
  return client
}

export async function captureHolderSnapshot() {
  const sql = await database()
  if (!sql) throw new Error('HOLDER_DATABASE_URL is not configured')
  const day = new Date().toISOString().slice(0, 10)
  const counts = await Promise.all(tokens.map(async ([network, address]) => {
    const response = await fetch(
      `https://api.geckoterminal.com/api/v2/networks/${network}/tokens/${address}/info`,
      { signal: AbortSignal.timeout(8000) },
    )
    if (!response.ok) throw new Error(`${network} holder feed returned HTTP ${response.status}`)
    const count = (await response.json()).data?.attributes?.holders?.count
    if (!Number.isSafeInteger(count) || count <= 0) throw new Error(`Invalid holder count for ${network}`)
    return count
  }))
  const [eth, base, sol] = counts
  await sql`insert into kendu_holder_snapshots (day, eth, base, sol)
    values (${day}, ${eth}, ${base}, ${sol})
    on conflict (day) do update set eth = excluded.eth, base = excluded.base, sol = excluded.sol`
  return { day, eth, base, sol }
}

export async function readHolderHistory() {
  const archive = (await readFile(new URL('../public/holders-history.csv', import.meta.url), 'utf8')).trimEnd()
  const sql = await database()
  if (!sql) return archive
  const cutoff = archive.slice(archive.lastIndexOf('\n') + 1).split(',')[0]
  const rows = await sql`select day::text as day, eth, base, sol
    from kendu_holder_snapshots where day > ${cutoff} order by day`
  return [archive, ...rows.map(({ day, eth, base, sol }) =>
    [day, eth, base, sol, eth + base + sol].join(','))].join('\n')
}
