// Minimale D1-Nachbildung auf node:sqlite (nur was der Worker nutzt)
import { DatabaseSync } from "node:sqlite";
export function makeD1() {
  const db = new DatabaseSync(":memory:");
  const isRead = (sql) => /^\s*(SELECT|WITH)\b/i.test(sql);
  let rowsWritten = 0;
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => { const r = db.prepare(sql).run(...args); rowsWritten += Number(r.changes); return { success: true, meta: { changes: Number(r.changes) } }; },
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
    // wie D1: batch ist eine Transaktion und liefert pro Anweisung ein Ergebnis mit results
    _exec: () => {
      if (isRead(sql)) return { success: true, results: db.prepare(sql).all(...args) };
      const r = db.prepare(sql).run(...args);
      rowsWritten += Number(r.changes);
      return { success: true, results: [], meta: { changes: Number(r.changes) } };
    },
  });
  return {
    prepare: (sql) => stmt(sql),
    batch: async (list) => {
      db.exec("BEGIN");
      try { const out = list.map((s) => s._exec()); db.exec("COMMIT"); return out; }
      catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    _db: db,
    get _rowsWritten() { return rowsWritten; },
  };
}
