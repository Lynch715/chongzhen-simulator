import { pathToFileURL } from 'node:url';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

export function collectEvents() {
  const dir = new URL('../src/data/events/', import.meta.url);
  const out = new URL('../src/data/event-index.json', import.meta.url);
  const events = readdirSync(dir).filter(name => name.endsWith('.json')).sort().map(name => {
    const event = JSON.parse(readFileSync(new URL(name, dir), 'utf8'));
    if (typeof event.id !== 'string' || !event.id || !event.title || !Array.isArray(event.options) || !event.options.length) {
      throw new Error(`事件文件缺少 id、title 或 options：${name}`);
    }
    return event;
  });
  if (new Set(events.map(e => e.id)).size !== events.length) throw new Error('奏折事件 ID 重复');
  events.sort((a,b) => (a.priority ?? 1000) - (b.priority ?? 1000));
  const output = JSON.stringify(events,null,2) + '\n';
  if (!existsSync(out) || output !== readFileSync(out, 'utf8')) writeFileSync(out, output);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) collectEvents();
