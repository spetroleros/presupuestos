// Trae de D&D Soft los comprobantes nuevos (con detalle) y las ventas por artículo.
// La llama el botón "Cargar ventas nuevas" de la app con el token del usuario (tiene que ser administrador).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { DOMParser } from "jsr:@b-fuze/deno-dom";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const B = "https://dydsoft.com/spetroleros/";
const N = (s: unknown) => parseFloat(String(s).replace(/[$\s.]/g, "").replace(",", ".")) || 0;
const txt = (e: any) => String(e?.textContent ?? "").replace(/\s+/g, " ").trim();
const P = (h: string) => new DOMParser().parseFromString(h, "text/html")!;
const iso = (d: Date) => {
  const a = new Date(d.getTime() - 3 * 3600e3); // hora de Argentina
  return a.toISOString().slice(0, 10);
};
const res = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const call = async (f: string, a: Record<string, unknown>) => {
    const { data, error } = await sb.rpc(f, a);
    if (error) throw new Error(error.message);
    return data;
  };
  let token = "";
  try { token = (await req.json()).token; } catch { /* */ }
  try {
    const yo = await call("yo", { p_token: token });
    if (!yo || yo.rol !== "admin") return res({ ok: false, error: "SOLO_ADMIN" }, 403);
  } catch (e) {
    return res({ ok: false, error: (e as Error).message }, 401);
  }
  const t0 = Date.now();
  try {
    const cred = await call("dd_credenciales", {});
    if (!cred?.usuario || !cred?.clave) throw new Error("SIN_CONEXION");

    // sesión propia en D&D (cookies)
    const jar = new Map<string, string>();
    const dd = async (url: string, init: RequestInit = {}): Promise<string> => {
      let u = url.startsWith("http") ? url : B + url;
      for (let i = 0; i < 6; i++) {
        const r = await fetch(u, {
          ...init,
          redirect: "manual",
          headers: { ...(init.headers || {}), Cookie: [...jar].map(([k, v]) => k + "=" + v).join("; "), "User-Agent": "Mozilla/5.0 SPetroleros-app" },
        });
        for (const c of r.headers.getSetCookie()) { const [kv] = c.split(";"); const i2 = kv.indexOf("="); jar.set(kv.slice(0, i2).trim(), kv.slice(i2 + 1)); }
        const loc = r.headers.get("location");
        if (r.status >= 300 && r.status < 400 && loc) { await r.body?.cancel(); u = new URL(loc, u).toString(); init = {}; continue; }
        return await r.text();
      }
      throw new Error("Demasiadas redirecciones en D&D");
    };
    await dd("index.php");
    await dd("index.php", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ module: "Users", action: "Authenticate", return_module: "", return_action: "", return_record: "", user_name: cred.usuario, user_password: cred.clave, Login: "" }).toString(),
    });
    const prueba = await dd("index.php?module=Facturab&action=index");
    if (/Ingreso al Sistema/.test(prueba)) throw new Error("LOGIN_DD");

    // 1) comprobantes (facturas A/B, remitos, notas de crédito)
    const est = await call("docs_estado", { p_token: token });
    const hoy = new Date(), ini = new Date(hoy);
    if (est?.hasta) { ini.setTime(new Date(est.hasta + "T12:00:00-03:00").getTime()); ini.setDate(ini.getDate() - 3); }
    else ini.setDate(ini.getDate() - 30);
    const desde = iso(ini), hasta = iso(hoy);
    const MODS: [string, string][] = [["Facturaa", "A"], ["Facturab", "B"], ["Facturaremito", "R"], ["NotaCreditoA", "NCA"], ["NotaCreditoB", "NCB"]];
    const filas: unknown[][] = [];
    for (const [mo, tipo] of MODS) {
      let pg = 1, viejas = 0, fin = false;
      const vistos = new Set<string>();
      while (!fin) {
        const lote = [pg, pg + 1, pg + 2, pg + 3];
        const rs = await Promise.all(lote.map(async (p) => {
          const d = P(await dd("index.php?module=" + mo + "&action=index&start=" + p));
          const rows: string[][] = [];
          for (const tr of d.querySelectorAll("tr")) {
            const a = (tr as any).querySelector('a[href*="record="]');
            if (!a) continue;
            const c = [...(tr as any).children].map(txt);
            if (c.length < 5 || !/^\d{4}-\d{8}$/.test(c[0])) continue;
            const fc = c.find((x) => /^\d{2}-\d{2}-\d{4}$/.test(x)), mt = c.find((x) => /^\$\s*-?[\d.]+,\d+$/.test(x));
            if (!fc || !mt) continue;
            const rec = (a.getAttribute("href").match(/record=(\d+)/) || [])[1] || "";
            rows.push([tipo, c[0], fc.slice(6) + "-" + fc.slice(3, 5) + "-" + fc.slice(0, 2), c[1], String(N(mt)), rec]);
          }
          return { p, rows };
        }));
        for (const r of rs) {
          if (!r.rows.length || vistos.has(r.rows[0][1])) { fin = true; continue; }
          vistos.add(r.rows[0][1]);
          for (const x of r.rows) if (x[2] >= desde && x[2] <= hasta) filas.push([x[0], x[1], x[2], x[3], +x[4], x[5]]);
          if (r.rows.every((x) => x[2] < desde)) viejas++; else viejas = 0;
        }
        if (viejas >= 2 || pg > 200) fin = true;
        pg += lote.length;
      }
    }
    await call("docs_cargar", { p_token: token, p: { desde, hasta, filas } });

    // 2) detalle de los comprobantes de los últimos 30 días que no lo tienen
    const MOD: Record<string, string> = { A: "Facturaa", B: "Facturab", R: "Facturaremito", NCA: "NotaCreditoA", NCB: "NotaCreditoB" };
    const falta: string[][] = (await call("docs_sin_detalle", { p_token: token })) || [];
    const det: unknown[] = [];
    const uno = async ([tipo, numero, rec]: string[]) => {
      const d = P(await dd("index.php?module=" + MOD[tipo] + "&action=DetailView&record=" + rec));
      const t = d.getElementById("proTab");
      if (!t) return;
      const L = [...t.querySelectorAll("tr")].map((r: any) => [...r.children])
        .filter((c: any[]) => c.length >= 6 && /crmTableRow/.test(c[0].getAttribute("class") || ""))
        .map((c: any[]) => [txt(c[0]), parseFloat(txt(c[2])) || 0, N(txt(c[c.length - 1]))]);
      det.push([tipo, numero, L]);
    };
    for (let i = 0; i < falta.length && Date.now() - t0 < 100e3; i += 6) await Promise.all(falta.slice(i, i + 6).map(uno));
    for (let i = 0; i < det.length; i += 150) await call("docs_detalle_cargar", { p_token: token, p: det.slice(i, i + 150) });

    // 3) ventas por artículo (informe "Productos facturados entre fechas"), días nuevos
    let diasV = 0;
    const ev = await call("ventas_estado", { p_token: token });
    if (ev?.hasta && Date.now() - t0 < 110e3) {
      const vi = new Date(new Date(ev.hasta + "T12:00:00-03:00").getTime()); vi.setDate(vi.getDate() - 3);
      const dias: string[] = [];
      for (const d = new Date(vi); iso(d) <= hasta; d.setDate(d.getDate() + 1)) dias.push(iso(d));
      const fv: unknown[][] = [];
      await Promise.all(dias.map(async (f) => {
        const d = P(await dd("index.php?module=Reports&action=SaveAndRun&record=16&folderid=2&fecha=" + f + "&fecha2=" + f));
        const tb = d.getElementById("talba_Contenido");
        if (!tb) return;
        for (const r of [...tb.querySelectorAll("tr")].slice(1)) {
          const c = [...(r as any).children].map(txt);
          if (c.length >= 4 && c[0]) fv.push([f, c[0], c[1], N(c[2]), N(c[3])]);
        }
      }));
      await call("ventas_cargar", { p_token: token, p: { desde: dias[0], hasta: dias[dias.length - 1], filas: fv } });
      diasV = dias.length;
    }
    await dd("index.php?module=Users&action=Logout").catch(() => "");
    const out = { ok: true, comprobantes: filas.length, detalles: det.length, faltanDetalles: Math.max(0, falta.length - det.length), diasVentas: diasV, segundos: Math.round((Date.now() - t0) / 1000) };
    await call("dd_sync_resultado", { p: out });
    return res(out);
  } catch (e) {
    const msg = (e as Error).message;
    await call("dd_sync_resultado", { p: { ok: false, error: msg } }).catch(() => {});
    return res({ ok: false, error: msg });
  }
});
