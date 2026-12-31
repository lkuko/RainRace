// Keep the browser build and provide a single-file edition for local play.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';

// Let Vite resolve the entire module graph, including lazy scenery, in memory.
// Keep the hashed web assets in dist intact.
const { output } = await build({ mode: 'offline', build: { write: false } });
const entry = output.find(file => file.type === 'chunk' && file.isEntry);
if (!entry || entry.imports.length || entry.dynamicImports.length || output.filter(file => file.type === 'chunk').length !== 1) {
  throw Error('Offline build must contain one self-contained JavaScript module');
}
function asset(name) {
  const file = output.find(item => item.type === 'asset' && item.fileName === name.replace(/^\.\//, ''));
  if (!file) throw Error('Missing offline asset ' + name);
  return file.source.toString();
}
const text = (name) => readFileSync(join('dist', name), 'utf8');
const embed = (name, mime) => 'data:' + mime + ';base64,' + readFileSync(join('dist', name)).toString('base64');
const notices = readdirSync('dist/licenses')
  .map((filename) => text(join('licenses', filename)))
  .join('\n\n');
const html = asset('index.html')
  .replace('./icon.svg', embed('icon.svg', 'image/svg+xml'))
  // A file: document cannot load a sibling web app manifest in WebKit.
  .replace(/<link rel="manifest" href="\.\/manifest\.webmanifest">/, '')
  .replace(/<link rel="stylesheet" crossorigin href="([^"]+)">/g, (_, src) => '<style>' + asset(src) + '</style>')
  .replace(/<script type="module" crossorigin src="([^"]+)"><\/script>/, (_, src) => {
    if (src !== './' + entry.fileName) throw Error('Unexpected offline entry ' + src);
    const code = entry.code.replace(/<\/script/gi, '<\\/script');
    return '<script type="module">' + code + '</script>';
  })
  .replace('</head>', () => '<script type="text/plain" id="licenses">\n' + notices + '\n</script>\n</head>');
if (!html.includes('<script type="module">') || !html.includes('data:font/woff2') || /(?:href|src)="\.\//.test(html)) {
  throw Error('Offline build has unexpected asset references');
}
writeFileSync('dist/RainRace.html', html);
