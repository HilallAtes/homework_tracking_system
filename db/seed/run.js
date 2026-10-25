// db/seed/ içindeki 01-*.js, 02-*.js ... dosyalarını sırayla çalıştırır.
// Her dosya async (client) => { ... } fonksiyonu export eder; hepsi tek transaction'da çalışır.
const fs = require('fs');
const path = require('path');
const apiPath = path.join(__dirname, '../../api');
require(require.resolve('dotenv', { paths: [apiPath] })).config({
  path: path.resolve(__dirname, '../../.env'),
  quiet: true,
});
const { Client } = require(require.resolve('pg', { paths: [apiPath] }));

async function main() {
  const files = fs.readdirSync(__dirname).filter((f) => /^\d+-.*\.js$/.test(f)).sort();
  if (files.length === 0) return console.log('Seed dosyası yok, atlanıyor.');
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query('BEGIN');
    for (const f of files) {
      await require(path.join(__dirname, f))(client);
      console.log(`seed: ${f}`);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
