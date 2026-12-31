import { expect, it } from 'vitest';
import { build } from 'vite';

const landscapes = ['/render/scenery.ts', '/render/inland.ts', '/render/neon.ts'];

async function chunks(mode: string) {
  const result = await build({ mode, logLevel: 'error', build: { write: false } });
  if (!('output' in result)) throw Error('Expected a single Vite build');
  return result.output.filter(file => file.type === 'chunk');
}

it('keeps each web script below 500 kB and fetches only the selected landscape', async () => {
  const scripts = await chunks('production');
  const entry = scripts.find(file => file.isEntry)!;
  const bytes = new TextEncoder();
  for (const file of scripts) {
    expect(bytes.encode(file.code).length, file.fileName).toBeLessThanOrEqual(500_000);
  }
  const scenes = landscapes.map(path => {
    const file = scripts.find(chunk => chunk.moduleIds.some(id => id.endsWith(path)));
    expect(file, path).toBeDefined();
    return file!;
  });
  expect(new Set(scenes).size).toBe(landscapes.length);
  const neon = scenes.find(file => file.moduleIds.some(id => id.endsWith('/render/neon.ts')))!;
  const rider = scripts.find(file => file.moduleIds.some(id => id.endsWith('/render/rider-v6.ts')))!;
  expect(rider.code).toMatch(/rider-v6-[\w-]+\.glb/);
  expect(entry.dynamicImports).toContain(rider.fileName);
  expect(scenes).not.toContain(rider);
  expect(neon.code).toMatch(/interchange-[\w-]+\.glb/);
  expect(neon.code).toMatch(/arena-[\w-]+\.glb/);
  expect(neon.code).toMatch(/waves-[\w-]+\.glb/);
  expect(neon.code).toMatch(/home-[\w-]+\.glb/);
  expect(entry.code).not.toContain('.glb');
  for (const file of scenes) {
    expect(entry.dynamicImports).toContain(file.fileName);
    expect(entry.imports).not.toContain(file.fileName);
    for (const other of scenes) {
      if (file !== other) expect(file.imports).not.toContain(other.fileName);
    }
  }
});

it('embeds all landscapes in the offline module without JS imports', async () => {
  const scripts = await chunks('offline');
  expect(scripts).toHaveLength(1);
  const [file] = scripts;
  expect(file.isEntry).toBe(true);
  expect(file.imports).toEqual([]);
  expect(file.dynamicImports).toEqual([]);
  expect(file.code.match(/data:model\/gltf-binary;base64,Z2xURg/g)).toHaveLength(5);
  expect(file.moduleIds.some(id => id.endsWith('/render/rider-v6.ts'))).toBe(true);
  for (const path of landscapes) expect(file.moduleIds.some(id => id.endsWith(path)), path).toBe(true);
});
