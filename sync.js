// Actualizador SPetroleros: se ejecuta desde el favorito "Actualizar precios SP" dentro de D&D Soft.
// Saldos de cuentas corrientes: informe "Saldos de Clientes" + ficha de cada deudor
const saldos = async (get, N, msg, token, call) => {
  const P = (h) => new DOMParser().parseFromString(h, "text/html");
  const nrm = (s) => String(s).trim().replace(/\s+/g, " ").toLowerCase();
  msg("Leyendo saldos de clientes...");
  const rep = P(await get("index.php?module=Reports&action=SaveAndRun&record=8&folderid=1"));
  const deud = [...rep.querySelectorAll("#talba_Contenido tr")]
    .slice(1)
    .map((t) => [...t.children].map((c) => c.innerText.trim()))
    .filter((r) => r[0] && N(r[2]) !== 0);
  const ficha = async (id) => {
    const d = P(await get("index.php?module=Accounts&action=DetailView&record=" + id));
    d.querySelectorAll("script,style").forEach((s) => s.remove());
    const t = d.body.innerText;
    const m = t.match(/Movimiento\s*\(Saldo:\s*\$\s*([-\d.,]+)\)/);
    if (!m) return null;
    const fin = t.indexOf("Servicios Asociados", m.index);
    const seg = t.slice(m.index, fin > 0 ? fin : undefined);
    const re = /(\d{2})-(\d{2})-(\d{4})\s*\n\s*\$\s*([-\d.,]+)/g;
    let x, desde = null;
    while ((x = re.exec(seg))) {
      if (N(x[4]) > 0) {
        const f = x[3] + "-" + x[2] + "-" + x[1];
        if (!desde || f < desde) desde = f;
      }
    }
    return { saldo: N(m[1]), desde };
  };
  const out = [], dudas = [];
  let k = 0;
  const uno = async (r) => {
    const s = P(await get("index.php?module=Accounts&action=index&query=true&search_field=accountname&search_text=" + encodeURIComponent(r[0]) + "&searchtype=BasicSearch"));
    const ids = [...new Set([...s.querySelectorAll('a[href*="module=Accounts"][href*="record="]')]
      .filter((a) => nrm(a.innerText) == nrm(r[0]))
      .map((a) => a.getAttribute("href").match(/record=(\d+)/)[1]))];
    let suma = 0;
    for (const id of ids) {
      const f = await ficha(id);
      if (f && Math.abs(f.saldo) > 0.5) { out.push([id, f.saldo, f.desde || ""]); suma += f.saldo; }
    }
    if (Math.abs(suma - N(r[2])) > 5) dudas.push(r[0]);
    msg("Leyendo saldos de clientes... " + ++k + "/" + deud.length);
  };
  for (let i = 0; i < deud.length; i += 4) await Promise.all(deud.slice(i, i + 4).map(uno));
  const r = await call("saldos_cargar", { p_token: token, p: out });
  const total = out.reduce((a, b) => a + Math.max(b[1], 0), 0);
  return "<br><b style=color:#00a36f>Saldos: " + r.clientes + " clientes deben $" + Math.round(total).toLocaleString("es-AR") + ".</b>" +
    (dudas.length ? "<br><span style=color:#c62828>Revisar en D&amp;D: " + dudas.join(", ") + "</span>" : "");
};
// Ventas por artículo y por día: informe "Productos facturados entre fechas"
const ventas = async (get, N, msg, token, call) => {
  const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const est = await call("ventas_estado", { p_token: token });
  const hoy = new Date();
  const ini = new Date(hoy);
  if (est && est.hasta) { const h = new Date(est.hasta + "T12:00"); ini.setTime(h.getTime()); ini.setDate(ini.getDate() - 3); }
  else ini.setDate(ini.getDate() - 364);
  const dias = [];
  for (const d = new Date(ini); iso(d) <= iso(hoy); d.setDate(d.getDate() + 1)) dias.push(iso(d));
  const filas = [];
  let k = 0;
  const uno = async (f) => {
    const t = await get("index.php?module=Reports&action=SaveAndRun&record=16&folderid=2&fecha=" + f + "&fecha2=" + f);
    const d = new DOMParser().parseFromString(t, "text/html");
    for (const r of [...d.querySelectorAll("#talba_Contenido tr")].slice(1)) {
      const c = [...r.children].map((x) => x.innerText.trim());
      if (c.length >= 4 && c[0]) filas.push([f, c[0], c[1], N(c[2]), N(c[3])]);
    }
    msg("Leyendo ventas... " + ++k + "/" + dias.length + " días");
  };
  for (let i = 0; i < dias.length; i += 6) await Promise.all(dias.slice(i, i + 6).map(uno));
  msg("Guardando ventas...");
  for (let i = 0; i < dias.length; i += 60) {
    const tramo = dias.slice(i, i + 60), d1 = tramo[0], d2 = tramo[tramo.length - 1];
    await call("ventas_cargar", { p_token: token, p: { desde: d1, hasta: d2, filas: filas.filter((x) => x[0] >= d1 && x[0] <= d2) } });
  }
  return "<br><b style=color:#00a36f>Ventas: " + dias.length + " días actualizados.</b>";
};
// Comprobantes de venta: Factura A/B y notas de crédito (formal) y Factura remito (informal)
const docs = async (get, N, msg, token, call) => {
  const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const est = await call("docs_estado", { p_token: token });
  const hoy = new Date(), ini = new Date(hoy);
  if (est && est.hasta) { ini.setTime(new Date(est.hasta + "T12:00").getTime()); ini.setDate(ini.getDate() - 3); }
  else ini.setDate(ini.getDate() - 364);
  const desde = iso(ini), hasta = iso(hoy);
  const MODS = [["Facturaa", "A"], ["Facturab", "B"], ["Facturaremito", "R"], ["NotaCreditoA", "NCA"], ["NotaCreditoB", "NCB"]];
  const filas = [];
  for (const [mo, tipo] of MODS) {
    let pg = 1, viejas = 0, fin = false;
    const vistos = new Set();
    while (!fin) {
      const lote = [pg, pg + 1, pg + 2, pg + 3, pg + 4, pg + 5];
      const res = await Promise.all(lote.map(async (p) => {
        const t = await get("index.php?module=" + mo + "&action=index&start=" + p);
        const d = new DOMParser().parseFromString(t, "text/html");
        const tot = +((d.body.textContent.replace(/\u00a0/g, " ").match(/Registros\s*\d+\s*-\s*\d+\s*de\s*(\d+)/) || [0, 0])[1]);
        const rows = [];
        for (const tr of d.querySelectorAll("tr")) {
          if (!tr.querySelector('a[href*="record="]')) continue;
          const c = [...tr.children].map((x) => x.innerText.trim());
          if (c.length < 5 || !/^\d{4}-\d{8}$/.test(c[0])) continue;
          const fc = c.find((x) => /^\d{2}-\d{2}-\d{4}$/.test(x)), mt = c.find((x) => /^\$\s*-?[\d.]+,\d+$/.test(x));
          if (!fc || !mt) continue;
          const f = fc.slice(6) + "-" + fc.slice(3, 5) + "-" + fc.slice(0, 2);
          const rec = (tr.querySelector('a[href*="record="]').getAttribute("href").match(/record=(\d+)/) || [])[1] || "";
          rows.push([tipo, c[0], f, c[1], N(mt), rec]);
        }
        return { p, rows, last: tot || 9999 };
      }));
      for (const r of res) {
        if (!r.rows.length || vistos.has(r.rows[0][1])) { fin = true; continue; }
        vistos.add(r.rows[0][1]);
        for (const x of r.rows) if (x[2] >= desde && x[2] <= hasta) filas.push(x);
        if (r.rows.every((x) => x[2] < desde)) viejas++; else viejas = 0;
        if (r.p >= r.last) fin = true;
      }
      if (viejas >= 2 || pg > 600) fin = true;
      pg += lote.length;
      msg("Leyendo comprobantes (" + mo.replace("Facturaremito", "remitos").replace("Facturaa", "facturas A").replace("Facturab", "facturas B").replace("NotaCredito", "notas de crédito ") + ")... página " + (pg - 1));
    }
  }
  await call("docs_cargar", { p_token: token, p: { desde, hasta, filas } });
  // detalle (artículos) de los comprobantes de los últimos 30 días que todavía no lo tienen
  const MOD = { A: "Facturaa", B: "Facturab", R: "Facturaremito", NCA: "NotaCreditoA", NCB: "NotaCreditoB" };
  const falta = (await call("docs_sin_detalle", { p_token: token })) || [];
  const det = [];
  let k = 0;
  const uno = async ([tipo, numero, rec]) => {
    const h = await get("index.php?module=" + MOD[tipo] + "&action=DetailView&record=" + rec);
    const d = new DOMParser().parseFromString(h, "text/html"), t = d.getElementById("proTab");
    if (t) det.push([tipo, numero, [...t.querySelectorAll(":scope > tbody > tr, :scope > tr")]
      .filter((r) => r.cells.length >= 6 && r.cells[0].classList.contains("crmTableRow"))
      .map((r) => [r.cells[0].textContent.replace(/\s+/g, " ").trim(), parseFloat(r.cells[2].textContent.trim()) || 0, N(r.cells[r.cells.length - 1].textContent)])]);
    msg("Leyendo detalle de comprobantes... " + ++k + "/" + falta.length);
  };
  for (let i = 0; i < falta.length; i += 6) await Promise.all(falta.slice(i, i + 6).map(uno));
  for (let i = 0; i < det.length; i += 150) await call("docs_detalle_cargar", { p_token: token, p: det.slice(i, i + 150) });
  const fo = filas.filter((x) => x[0] == "A" || x[0] == "B").length, inf = filas.filter((x) => x[0] == "R").length;
  return "<br><b style=color:#00a36f>Comprobantes: " + fo + " facturas y " + inf + " remitos.</b>";
};
(async () => {
  if (!/dydsoft/.test(location.host)) {
    alert("Abrí D&D Soft primero");
    return;
  }
  const SB = "https://ugmhxnunpbeqxnfyflaf.supabase.co",
    K = "sb_publishable_WNo-ipuDjoRL-hcWBWvY7A_32vQ6w7a";
  const d = document.createElement("div");
  d.style.cssText =
    "position:fixed;inset:20px;z-index:99999;background:#fff;border:4px solid #00a36f;border-radius:12px;padding:20px;font:17px sans-serif;display:flex;flex-direction:column;gap:12px;max-width:420px;margin:auto;height:max-content";
  d.innerHTML =
    "<b style=color:#213b8b;font-size:22px>Actualizar precios SP</b><div style=font-size:14px;color:#555>Precios, stock, clientes, saldos y ventas</div><input id=spu placeholder=Usuario style=font-size:17px;padding:10px><input id=spc type=password placeholder=Clave style=font-size:17px;padding:10px><button id=spb style=font-size:18px;padding:12px;background:#00a36f;color:#fff;border:0;border-radius:8px>Actualizar</button><div id=spm></div><button id=spx style=padding:8px>Cerrar</button>";
  document.body.appendChild(d);
  const m = d.querySelector("#spm");
  d.querySelector("#spx").onclick = () => d.remove();
  const call = (f, a) =>
    fetch(SB + "/rest/v1/rpc/" + f, {
      method: "POST",
      headers: { apikey: K, "Content-Type": "application/json" },
      body: JSON.stringify(a),
    }).then(async (r) => {
      const j = await r.json().catch(() => null);
      if (!r.ok) throw new Error((j && j.message) || "ERROR");
      return j;
    });
  d.querySelector("#spb").onclick = async () => {
    try {
      m.textContent = "Ingresando...";
      const l = await call("login", {
        p_usuario: d.querySelector("#spu").value,
        p_clave: d.querySelector("#spc").value,
      });
      const B = location.href
        .replace(/index\.php.*$/, "")
        .replace(/[^/]*$/, "");
      const N = (s) =>
        parseFloat(
          String(s)
            .replace(/[$\s.]/g, "")
            .replace(",", "."),
        ) || 0;
      const P = new Map(),
        C = new Map();
      const get = (u) =>
        fetch(B + u, { credentials: "include" }).then((r) => r.text());
      const all = async (mo, fn) => {
        const r0 = await get(
          "index.php?module=" + mo + "&action=index&start=1",
        );
        if (/Ingreso al Sistema/.test(r0))
          throw new Error("Entrá a D&D Soft con tu usuario primero");
        const n = +(r0.match(/de\s*(\d+)/) || [0, 1])[1];
        // Se leen páginas hasta que no aparezcan registros nuevos; el total que informa D&D es solo orientativo.
        const vistos = new Set();
        const re = new RegExp("module=" + mo + "\\b.*[?&]record=(\\d+)");
        let fin = false;
        for (let i = 1; !fin; i += 8) {
          if (i > 1500) throw new Error("D&D devolvió demasiadas páginas. No se cambió nada.");
          const ps = [...Array(8)].map((_, k) => i + k);
          const hs = await Promise.all(
            ps.map((p) =>
              p == 1
                ? r0
                : get("index.php?module=" + mo + "&action=index&start=" + p),
            ),
          );
          for (let k = 0; k < hs.length; k++) {
            if (/Ingreso al Sistema/.test(hs[k]))
              throw new Error("Se cortó la sesión de D&D. Entrá de nuevo y repetí la actualización");
            const doc = new DOMParser().parseFromString(hs[k], "text/html");
            const antes = vistos.size;
            for (const a of doc.querySelectorAll('a[href*="record="]')) {
              const x = a.getAttribute("href").match(re);
              if (x) vistos.add(x[1]);
            }
            fn(doc);
            if (vistos.size == antes && ps[k] >= n) {
              fin = true;
              break;
            }
          }
          m.textContent =
            "Leyendo " +
            (mo == "Products" ? "artículos" : "clientes") +
            "... " +
            vistos.size;
        }
      };
      await all("Products", (doc) => {
        for (const tr of doc.querySelectorAll("tr")) {
          const a = tr.querySelector(
            'a[href*="module=Products"][href*="record="]',
          );
          const c = [...tr.children]
            .filter((x) => x.tagName == "TD")
            .map((t) => t.innerText.trim());
          if (!a || c.length < 6) continue;
          const pc = c.filter((x) => /^\$/.test(x));
          if (pc.length < 2) continue;
          const i = c.indexOf(pc[0]);
          const id = a.getAttribute("href").match(/record=(\d+)/)[1];
          P.set(id, [
            id,
            c[i - 4],
            c[i - 3],
            c[i - 2],
            N(c[i - 1]),
            N(pc[0]),
            N(pc[1]),
          ]);
        }
      });
      await all("Accounts", (doc) => {
        for (const tr of doc.querySelectorAll("tr")) {
          const a = tr.querySelector(
            'a[href*="module=Accounts"][href*="record="]',
          );
          const c = [...tr.children]
            .filter((x) => x.tagName == "TD")
            .map((t) => t.innerText.trim());
          if (!a || c.length < 6) continue;
          const id = a.getAttribute("href").match(/record=(\d+)/)[1];
          C.set(id, [id, c[0], c[1], c[3], c[4], c[5]]);
        }
      });
      m.textContent = "Guardando...";
      const r = await call("sync_cargar", {
        p_token: l.token,
        p: { p: [...P.values()], c: [...C.values()] },
      });
      let sal = "";
      try {
        sal = await saldos(get, N, (t) => (m.textContent = t), l.token, call);
      } catch (e) {
        sal = "<br><span style=color:#c62828>Los saldos no se pudieron traer: " + e.message + "</span>";
      }
      try {
        sal += await ventas(get, N, (t) => (m.textContent = t), l.token, call);
      } catch (e) {
        sal += "<br><span style=color:#c62828>Las ventas no se pudieron traer: " + e.message + "</span>";
      }
      try {
        sal += await docs(get, N, (t) => (m.textContent = t), l.token, call);
      } catch (e) {
        sal += "<br><span style=color:#c62828>Los comprobantes no se pudieron traer: " + e.message + "</span>";
      }
      await call("logout", { p_token: l.token });
      m.innerHTML =
        "<b style=color:#00a36f>Listo: " +
        r.productos +
        " artículos y " +
        r.clientes +
        " clientes actualizados.</b>" +
        sal;
    } catch (e) {
      m.innerHTML =
        "<b style=color:#c62828>" +
        ({
          DATOS_INCORRECTOS: "Usuario o clave incorrectos",
          SOLO_ADMIN: "Solo un administrador puede actualizar",
        }[e.message] || e.message) +
        "</b>";
    }
  };
})();
