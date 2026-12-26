import { sql } from '../src/lib/db.js';
import { migrate } from '../src/lib/migrate.js';

try {
  const applied = await migrate();
  console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Nothing to apply');
} finally {
  await sql.end();
}
