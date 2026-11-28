import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
const store = new Map();
globalThis.caches = { default: {
  async match(req){ const r = store.get(req.url); return r ? r.clone() : undefined; },
  async put(req,res){ store.set(req.url, res.clone()); },
}};
