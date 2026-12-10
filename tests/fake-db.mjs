// tests/fake-db.mjs: Lightweight in-memory Firestore fake supporting knowledge-desk and (default).
import { ConflictError } from '../lib/desk-core/firestore.mjs';

export function makeFakeDb(projectId = 'your-gcp-project', databaseId = '(default)') {
  const store = new Map();
  let ver = 0;

  function clone(v) {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }

  return {
    projectId,
    databaseId,
    async read(path) {
      const rec = store.get(path);
      return rec ? clone(rec) : null;
    },
    async write(path, data) {
      ver += 1;
      const parts = path.split('/');
      const rec = { ...clone(data), id: parts[parts.length - 1], _updateTime: `v${ver}` };
      store.set(path, rec);
      return clone(rec);
    },
    async createOnly(path, data) {
      if (store.has(path)) throw new ConflictError(`Already exists: ${path}`);
      return this.write(path, data);
    },
    async updateIfUnmodified(path, data, updateTime) {
      const cur = store.get(path);
      if (!cur || cur._updateTime !== updateTime) throw new ConflictError(`Precondition failed: ${path}`);
      return this.write(path, data);
    },
    async patchFields(path, fields) {
      const cur = store.get(path) || {};
      return this.write(path, { ...cur, ...fields });
    },
    async remove(path) {
      store.delete(path);
    },
    async listCollection(col) {
      const prefix = `${col}/`;
      const out = [];
      for (const [k, v] of store.entries()) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) out.push(clone(v));
      }
      return out;
    },
    async query({ collectionId, filters = [], orderBy = null, limit = 100 }) {
      const rows = await this.listCollection(collectionId);
      const matched = rows.filter((row) => filters.every((f) => {
        const val = row[f.field];
        if (f.op === 'EQUAL') return val === f.value;
        if (f.op === 'GREATER_THAN') return String(val || '') > String(f.value || '');
        if (f.op === 'LESS_THAN') return String(val || '') < String(f.value || '');
        return true;
      }));
      if (orderBy?.field) {
        matched.sort((a, b) => {
          const av = String(a[orderBy.field] || '');
          const bv = String(b[orderBy.field] || '');
          return orderBy.direction === 'ASCENDING' ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      return matched.slice(0, limit);
    },
  };
}

export function makeTestCtx(nowStart = Date.parse('2026-12-10T12:00:00.000Z')) {
  let tick = nowStart;
  return {
    addonKey: 'knowledge_desk',
    config: { projectId: 'your-gcp-project', dbName: 'knowledge-desk', agentName: 'Knowledge Curator' },
    db: makeFakeDb('your-gcp-project', 'knowledge-desk'),
    defaultDb: makeFakeDb('your-gcp-project', '(default)'),
    now: () => { tick += 1000; return tick; },
  };
}
