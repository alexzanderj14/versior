// Sube el sitio a InfinityFree archivo por archivo. Si el servidor corta la conexion,
// se reconecta y sigue con el mismo archivo; los que ya estan completos (mismo tamano) se saltan.
// Paginas, codigo y estilos se suben siempre (un cambio puede no alterar el tamano) e index.html va
// al final, solo si todo lo demas llego, para que nunca apunte a archivos que faltan.
// No borra nada del servidor. Uso: node subir-infinityfree.cjs  (DRY=1 solo muestra el orden)
const fs = require('fs');
const path = require('path');

const REMOTE_ROOT = 'versiorimports.is-best.net/htdocs';
const EXCLUDE = [/^\.git/, /^\.github\//, /^\.impeccable\//, /^node_modules\//, /^\.claude\//];
const ALWAYS = /(\.(html|js|css|xml|txt)|^\.htaccess)$/;

function walk(dir = '.') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const rel = path.posix.join(dir === '.' ? '' : dir, entry.name);
    if (EXCLUDE.some(re => re.test(rel + (entry.isDirectory() ? '/' : '')))) return [];
    return entry.isDirectory() ? walk(rel) : [rel];
  });
}

const files = walk();
const rank = f => (f === 'index.html' ? 2 : ALWAYS.test(path.posix.basename(f)) ? 1 : 0);
files.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
console.assert(files.at(-1) === 'index.html', 'index.html debe subir al final');
console.assert(!files.some(f => f.startsWith('.git')), 'no se sube .git ni .github');

if (process.env.DRY) {
  console.log(files.join('\n'));
  process.exit(0);
}

const { Client } = require('basic-ftp');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let client = null;
let home = '/';
const remoteDirs = new Map();

async function connect() {
  if (client) client.close();
  client = new Client(30000);
  await client.access({
    host: 'ftpupload.net',
    user: process.env.FTP_USERNAME.trim(),
    password: process.env.FTP_PASSWORD.replace(/[\r\n]+$/, ''),
    secure: true,
  });
  home = await client.pwd();
}

async function remoteSize(dir, name) {
  if (!remoteDirs.has(dir)) {
    let list = [];
    try { list = await client.list(path.posix.join(home, REMOTE_ROOT, dir)); } catch { /* carpeta nueva */ }
    remoteDirs.set(dir, new Map(list.map(f => [f.name, f.size])));
  }
  return remoteDirs.get(dir).get(name);
}

async function upload(rel) {
  const dir = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel);
  const name = path.posix.basename(rel);
  if (!ALWAYS.test(name) && (await remoteSize(dir, name)) === fs.statSync(rel).size) return 'ya estaba';
  await client.cd(home);
  await client.ensureDir(path.posix.join(REMOTE_ROOT, dir));
  await client.uploadFrom(rel, name);
  remoteDirs.get(dir)?.set(name, fs.statSync(rel).size);
  return 'subido';
}

(async () => {
  const failed = [];
  for (const rel of files) {
    if (rel === 'index.html' && failed.length) break;
    for (let attempt = 1; ; attempt++) {
      try {
        if (!client || client.closed) await connect();
        console.log(`${await upload(rel)}: ${rel}`);
        break;
      } catch (error) {
        if (/\b530\b/.test(error.message)) throw error; // credenciales: no insistir para no bloquear la cuenta
        console.log(`corte en ${rel} (intento ${attempt}): ${error.message}`);
        if (client) client.close();
        if (attempt === 8) { failed.push(rel); break; }
        await sleep(Math.min(60000, 10000 * attempt));
      }
    }
  }
  if (client) client.close();
  if (failed.length) {
    console.error('No se pudieron subir: ' + failed.join(', ') + ' (index.html no se cambio)');
    process.exit(1);
  }
  console.log('Publicado completo en InfinityFree');
})().catch(error => { console.error(error.message); process.exit(1); });
