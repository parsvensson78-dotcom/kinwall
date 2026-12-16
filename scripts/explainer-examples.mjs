// Copies the "Hur funkar det?" pages Claude gets as an example of the look (server/src/assistant-explain.ts)
// from web/public/hur-funkar-det into server/src/explainer-examples.json, which both the Worker and Node
// can import. Run it after replacing one of those pages; server/test/explainers.test.ts checks they match.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const FILES = ['varfor-ramlar-allt-ner.html', 'jordens-gravitation.html'];
const out = Object.fromEntries(FILES.map((f) => [f, readFileSync(path.join(root, 'web', 'public', 'hur-funkar-det', f), 'utf8')]));
writeFileSync(path.join(root, 'server', 'src', 'explainer-examples.json'), JSON.stringify(out, null, 0) + '\n');
console.log('wrote server/src/explainer-examples.json');
