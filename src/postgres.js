function postgresSql(sql) {
  let result = '';
  let quote = '';
  let parameter = 0;
  for (let index = 0; index < sql.length; index++) {
    const character = sql[index];
    if (quote) {
      result += character;
      if (character === quote) {
        if (sql[index + 1] === quote) result += sql[++index];
        else quote = '';
      } else if (character === '\\' && quote === "'" && index + 1 < sql.length) {
        result += sql[++index];
      }
    } else if (character === "'" || character === '"') {
      quote = character;
      result += character;
    } else if (character === '?') {
      result += '$' + ++parameter;
    } else {
      result += character;
    }
  }
  if (quote) throw new Error('Unterminated quoted value in database query.');
  return result;
}

function resultOf(result) {
  return {success:true,results:result.rows,meta:{changes:result.rowCount || 0}};
}

export function createPostgresDatabase(pool) {
  function statement(sql, values = []) {
    const text = postgresSql(sql);
    return {
      bind(...nextValues) { return statement(sql, nextValues); },
      async first(column) {
        const {rows} = await pool.query(text, values);
        const row = rows[0] ?? null;
        return column === undefined || row === null ? row : row[column];
      },
      async all() { return resultOf(await pool.query(text, values)); },
      async run() { return resultOf(await pool.query(text, values)); },
      async execute(client = pool) { return resultOf(await client.query(text, values)); }
    };
  }

  return {
    prepare: sql => statement(sql),
    async batch(statements) {
      const client = typeof pool.connect === 'function' ? await pool.connect() : pool;
      let began = false;
      try {
        await client.query('BEGIN');
        began = true;
        const results = [];
        for (const item of statements) results.push(await item.execute(client));
        await client.query('COMMIT');
        return results;
      } catch (error) {
        if (began) {
          try {
            await client.query('ROLLBACK');
          } catch (rollbackError) {
            throw new AggregateError([error, rollbackError], 'Database batch and rollback both failed.', {cause:error});
          }
        }
        throw error;
      } finally {
        if (client !== pool) client.release();
      }
    }
  };
}

export async function ensurePostgresSchema(pool, ...schemas) {
  const client = typeof pool.connect === 'function' ? await pool.connect() : pool;
  try {
    await client.query('BEGIN');
    for (const schema of schemas) {
      for (const sql of schema.split(';').map(part => part.trim()).filter(Boolean)) {
        await client.query(sql);
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      throw new AggregateError([error, rollbackError], 'Schema initialization and rollback both failed.', {cause:error});
    }
    throw error;
  } finally {
    if (client !== pool) client.release();
  }
}
