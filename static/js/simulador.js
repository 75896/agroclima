(function () {
  "use strict";

  const NS_SVG = "http://www.w3.org/2000/svg";
  const raiz = document.getElementById("app-simulador");
  if (!raiz) return;

  const RUTAS = {
    zonas: raiz.dataset.urlZonas,
    parametros: raiz.dataset.urlParametros,
    simular: raiz.dataset.urlSimular,
    escenarios: raiz.dataset.urlEscenarios,
    descargar: raiz.dataset.urlDescargar,
  };
  const BOTONES = ["btn-simular", "btn-escenarios", "btn-descargar", "btn-restablecer"];
  const MESES = ["Sep", "Oct", "Nov", "Dic", "Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago"];
  const INICIO_MES = [1, 31, 62, 92, 123, 154, 182, 213, 243, 274, 304, 335];
  const CLASE_CONDICION = ["c-favorable", "c-sequia", "c-exceso"];

  const estado = { definicion: null, resultado: null, escenarios: null, ocupado: false, infoBase: "" };

  const $ = (id) => document.getElementById(id);

  function fmt(x, decimales) {
    const d = decimales || 0;
    return Number(x).toLocaleString("es", { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  function el(tag, attrs, texto) {
    const e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach((k) => e.setAttribute(k, attrs[k]));
    if (texto !== undefined && texto !== null) e.textContent = texto;
    return e;
  }

  function s(tag, attrs, texto) {
    const e = document.createElementNS(NS_SVG, tag);
    if (attrs) Object.keys(attrs).forEach((k) => e.setAttribute(k, attrs[k]));
    if (texto !== undefined && texto !== null) e.textContent = texto;
    return e;
  }

  function desplazar(nodo) {
    if (!nodo.scrollIntoView) return;
    const reducido = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    nodo.scrollIntoView({ behavior: reducido ? "auto" : "smooth", block: "start" });
  }

  // Comunicación con el servidor

  function post(cuerpo) {
    return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) };
  }

  function errorApi(mensajes) {
    const e = new Error("api");
    e.mensajes = mensajes;
    return e;
  }

  async function leerErrores(respuesta) {
    let datos = null;
    try { datos = await respuesta.json(); } catch (_) { /* respuesta sin JSON */ }
    return datos && datos.errores ? datos.errores : ["El servidor respondió con un error (" + respuesta.status + ")."];
  }

  async function pedirJSON(url, opciones) {
    const respuesta = await fetch(url, opciones);
    if (!respuesta.ok) throw errorApi(await leerErrores(respuesta));
    return respuesta.json();
  }

  // Mensajes y estado de la pantalla

  function pintarAvisos(lista) {
    const c = $("avisos");
    c.replaceChildren(el("strong", null, "Importante"));
    const ul = el("ul");
    lista.forEach((a) => ul.appendChild(el("li", null, a)));
    c.appendChild(ul);
  }

  function mostrarErrores(lista) {
    const c = $("errores");
    c.replaceChildren(el("strong", null, lista.length > 1 ? "Revise los siguientes datos:" : "Revise este dato:"));
    const ul = el("ul");
    lista.forEach((m) => ul.appendChild(el("li", null, m)));
    c.appendChild(ul);
    c.hidden = false;
    desplazar(c);
  }

  function ocultarErrores() {
    $("errores").hidden = true;
  }

  function habilitar(si) {
    BOTONES.forEach((id) => { $(id).disabled = !si; });
  }

  async function ejecutar(tarea) {
    if (estado.ocupado) return;
    estado.ocupado = true;
    ocultarErrores();
    habilitar(false);
    $("cargando").hidden = false;
    try {
      await tarea();
    } catch (e) {
      mostrarErrores(e.mensajes || ["No se pudo completar la operación. Revise su conexión e intente de nuevo."]);
    } finally {
      $("cargando").hidden = true;
      habilitar(true);
      estado.ocupado = false;
    }
  }

  function marcarDesactualizado() {
    if (!estado.resultado) return;
    $("info-corrida").textContent = estado.infoBase + " La configuración cambió: pulse Simular para actualizar los resultados.";
  }

  // Formulario de parámetros

  function textoCampo(d) {
    return d.nombre + (d.unidad && d.nombre.indexOf(d.unidad) === -1 ? " (" + d.unidad + ")" : "");
  }

  function semillaAleatoria() {
    return Math.floor(Math.random() * (Math.pow(2, 32) - 1)) + 1;
  }

  function construirFormulario(def) {
    const contenedor = $("campos-generales");
    contenedor.replaceChildren();
    def.generales.forEach((d) => {
      const id = "g-" + d.clave;
      const campo = el("div", { class: "campo" });
      const entrada = el("input", {
        type: "number", id: id, name: id, value: d.valor, min: d.min, max: d.max,
        step: d.entero ? "1" : "any", inputmode: d.entero ? "numeric" : "decimal",
        "aria-describedby": id + "-ayuda",
      });
      entrada.dataset.clave = d.clave;
      campo.appendChild(el("label", { for: id }, textoCampo(d)));
      campo.appendChild(entrada);
      campo.appendChild(el("small", { class: "nota", id: id + "-ayuda" }, "Entre " + fmt(d.min, 0) + " y " + fmt(d.max, 0)));
      if (d.clave === "semilla") {
        const boton = el("button", { type: "button", class: "boton secundario pequeno" }, "Semilla al azar");
        boton.addEventListener("click", () => {
          entrada.value = semillaAleatoria();
          marcarDesactualizado();
        });
        campo.appendChild(boton);
      }
      contenedor.appendChild(campo);
    });

    const cuerpo = $("tabla-epoca").tBodies[0];
    cuerpo.replaceChildren();
    def.epoca.forEach((d) => {
      const fila = el("tr");
      fila.appendChild(el("th", { scope: "row" }, d.nombre + " (" + d.simbolo + (d.unidad ? ", " + d.unidad : "") + ")"));
      d.valores.forEach((v, i) => {
        const id = "e-" + d.clave + "-" + i;
        const celda = el("td");
        const entrada = el("input", {
          type: "number", id: id, name: id, value: v, min: d.min, max: d.max, step: "any", inputmode: "decimal",
        });
        entrada.dataset.clave = d.clave;
        entrada.dataset.indice = String(i);
        celda.appendChild(el("label", { for: id, class: "solo-lector" }, d.nombre + ", época " + def.epocas[i].toLowerCase()));
        celda.appendChild(entrada);
        fila.appendChild(celda);
      });
      cuerpo.appendChild(fila);
    });
  }

  function numero(entrada) {
    const texto = entrada.value.trim();
    return texto === "" ? null : Number(texto);
  }

  function recogerCuerpo() {
    const cuerpo = { zona: $("zona").value };
    if ($("modo-avanzado").checked) {
      const generales = {};
      $("campos-generales").querySelectorAll("input").forEach((i) => { generales[i.dataset.clave] = numero(i); });
      const epoca = {};
      $("tabla-epoca").querySelectorAll("input").forEach((i) => {
        if (!epoca[i.dataset.clave]) epoca[i.dataset.clave] = [];
        epoca[i.dataset.clave][Number(i.dataset.indice)] = numero(i);
      });
      cuerpo.generales = generales;
      cuerpo.epoca = epoca;
    }
    return cuerpo;
  }

  async function cargarZona(id) {
    const def = await pedirJSON(RUTAS.parametros + "?zona=" + encodeURIComponent(id));
    estado.definicion = def;
    estado.resultado = null;
    estado.escenarios = null;
    $("fuente-zona").textContent = def.zona.fuente || "";
    pintarAvisos(def.avisos);
    construirFormulario(def);
    $("resultados").hidden = true;
    $("escenarios").hidden = true;
  }

  // Resultados

  function pintarResumen(r) {
    const res = r.resumen;
    estado.infoBase = "Se simularon " + fmt(r.K) + " años con la semilla " + r.semilla_usada + ". Zona: " + r.zona.nombre + ".";
    $("info-corrida").textContent = estado.infoBase;
    $("res-criticos").textContent = fmt(res.Pc * 10, 1) + " de cada 10";
    $("res-criticos-texto").textContent = "Aproximadamente el " + fmt(res.Pc * 100, 0) +
      " % de los años simulados tuvo más del " + fmt(r.theta * 100, 0) +
      " % de los días de la campaña con sequía o exceso de humedad.";
    $("res-ir").textContent = fmt(res.IR_prom, 3);
    $("res-ns").textContent = fmt(res.NS, 1);
    $("res-nf").textContent = fmt(res.NF, 1);
    $("res-ne").textContent = fmt(res.NE, 1);
  }

  function pintarTablaEscenarios(datos) {
    const cuerpo = $("tabla-escenarios").tBodies[0];
    cuerpo.replaceChildren();
    datos.escenarios.forEach((e) => {
      const fila = el("tr", e.nombre === "Base" ? { class: "fila-base" } : null);
      [e.nombre, fmt(e.resumen.NS, 1), fmt(e.resumen.NF, 1), fmt(e.resumen.NE, 1), fmt(e.resumen.IR_prom, 3),
        fmt(e.resumen.Pc * 10, 1) + " de cada 10"].forEach((t) => fila.appendChild(el("td", null, t)));
      cuerpo.appendChild(fila);
    });
  }

  // Gráficos (SVG sin bibliotecas externas)

  function ancho(contenedor) {
    return Math.max(280, Math.floor(contenedor.clientWidth || 600));
  }

  function nuevoSvg(contenedor, W, H) {
    contenedor.replaceChildren();
    const svg = s("svg", { viewBox: "0 0 " + W + " " + H, width: W, height: H, focusable: "false", "aria-hidden": "true" });
    contenedor.appendChild(svg);
    return svg;
  }

  function paso(v) {
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const f = v / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  }

  function dibujarHistograma(h, theta, contenedor) {
    const W = ancho(contenedor), H = 300, m = { t: 16, r: 12, b: 46, l: 48 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const svg = nuevoSvg(contenedor, W, H);
    const maxC = Math.max(1, Math.max.apply(null, h.conteos));
    const pasoY = Math.max(1, paso(maxC / 4));
    const ymax = pasoY * Math.ceil(maxC / pasoY);
    const x = (v) => m.l + v * iw;
    const y = (v) => m.t + ih - (v / ymax) * ih;

    for (let v = 0; v <= ymax + 1e-9; v += pasoY) {
      svg.appendChild(s("line", { x1: m.l, x2: m.l + iw, y1: y(v), y2: y(v), class: "rejilla" }));
      svg.appendChild(s("text", { x: m.l - 6, y: y(v) + 4, class: "texto-eje", "text-anchor": "end" }, fmt(v, 0)));
    }
    h.conteos.forEach((c, i) => {
      const x0 = x(h.bordes[i]), x1 = x(h.bordes[i + 1]);
      const barra = s("rect", { x: x0 + 1, y: y(c), width: Math.max(1, x1 - x0 - 2), height: m.t + ih - y(c), class: "barra" });
      barra.appendChild(s("title", null, fmt(h.bordes[i], 2) + " a " + fmt(h.bordes[i + 1], 2) + ": " + fmt(c) + " años"));
      svg.appendChild(barra);
    });
    for (let v = 0; v <= 1.0001; v += 0.2) {
      svg.appendChild(s("text", { x: x(v), y: H - m.b + 16, class: "texto-eje", "text-anchor": "middle" }, fmt(v, 1)));
    }
    const xu = x(theta);
    svg.appendChild(s("line", { x1: xu, x2: xu, y1: m.t, y2: m.t + ih, class: "umbral" }));
    const alFinal = xu > W * 0.7;
    svg.appendChild(s("text", { x: alFinal ? xu - 5 : xu + 5, y: m.t + 11, class: "etiqueta-umbral", "text-anchor": alFinal ? "end" : "start" },
      "Umbral " + fmt(theta, 2)));
    svg.appendChild(s("text", { x: m.l + iw / 2, y: H - 8, class: "titulo-eje", "text-anchor": "middle" }, "Índice de riesgo anual (IR)"));
    svg.appendChild(s("text", { x: 12, y: m.t + ih / 2, class: "titulo-eje", "text-anchor": "middle", transform: "rotate(-90 12 " + (m.t + ih / 2) + ")" }, "Años simulados"));
  }

  function dibujarAnio(r, contenedor) {
    const e = r.ejemplo, N = e.P.length;
    const W = ancho(contenedor), m = { l: 48, r: 12 }, iw = W - m.l - m.r;
    const top = 10, alt1 = 110, alt2 = 120, alt3 = 22, sep = 26;
    const y1 = top, y2 = y1 + alt1 + sep, y3 = y2 + alt2 + sep;
    const H = y3 + alt3 + 52;
    const svg = nuevoSvg(contenedor, W, H);
    const x = (d) => m.l + ((d - 1) / (N - 1)) * iw;
    const wd = iw / N;
    const c0 = r.campania[0], c1 = r.campania[1];

    [[y1, alt1], [y2, alt2]].forEach((p) => {
      svg.appendChild(s("rect", { x: x(c0) - wd / 2, y: p[0], width: (c1 - c0 + 1) * wd, height: p[1], class: "banda-campania" }));
      svg.appendChild(s("line", { x1: m.l, x2: m.l + iw, y1: p[0] + p[1], y2: p[0] + p[1], class: "rejilla" }));
    });

    // Lluvia diaria
    const pmax = Math.max(1, Math.max.apply(null, e.P));
    const pasoP = Math.max(1, paso(pmax / 3));
    const ymaxP = pasoP * Math.ceil(pmax / pasoP);
    const yP = (v) => y1 + alt1 - (v / ymaxP) * alt1;
    for (let v = 0; v <= ymaxP + 1e-9; v += pasoP) {
      svg.appendChild(s("text", { x: m.l - 6, y: yP(v) + 4, class: "texto-eje", "text-anchor": "end" }, fmt(v, 0)));
    }
    let trazo = "";
    e.P.forEach((v, i) => { if (v > 0) trazo += "M" + x(i + 1).toFixed(1) + " " + (y1 + alt1) + "V" + yP(v).toFixed(1); });
    svg.appendChild(s("path", { d: trazo, class: "lluvia", "stroke-width": Math.max(1, wd) }));
    svg.appendChild(s("text", { x: 12, y: y1 + alt1 / 2, class: "titulo-eje", "text-anchor": "middle", transform: "rotate(-90 12 " + (y1 + alt1 / 2) + ")" }, "Lluvia (mm)"));

    // Agua del suelo
    const yS = (v) => y2 + alt2 - (v / r.C) * alt2;
    svg.appendChild(s("line", { x1: m.l, x2: m.l + iw, y1: yS(r.C), y2: yS(r.C), class: "linea-c" }));
    svg.appendChild(s("line", { x1: m.l, x2: m.l + iw, y1: yS(r.S_umbral), y2: yS(r.S_umbral), class: "umbral" }));
    [0, r.S_umbral, r.C].forEach((v) => {
      svg.appendChild(s("text", { x: m.l - 6, y: yS(v) + 4, class: "texto-eje", "text-anchor": "end" }, fmt(v, 0)));
    });
    svg.appendChild(s("text", { x: m.l + iw - 4, y: yS(r.S_umbral) - 4, class: "etiqueta-umbral", "text-anchor": "end" }, "Umbral de estrés"));
    svg.appendChild(s("text", { x: m.l + iw - 4, y: yS(r.C) + 13, class: "texto-eje", "text-anchor": "end" }, "Capacidad del suelo"));
    const puntos = e.S.map((v, i) => (i ? "L" : "M") + x(i + 1).toFixed(1) + " " + yS(v).toFixed(1)).join("");
    svg.appendChild(s("path", { d: puntos, class: "suelo" }));
    svg.appendChild(s("text", { x: 12, y: y2 + alt2 / 2, class: "titulo-eje", "text-anchor": "middle", transform: "rotate(-90 12 " + (y2 + alt2 / 2) + ")" }, "Agua del suelo (mm)"));

    // Condición de cada día de la campaña, agrupando días seguidos iguales
    let ini = c0 - 1;
    for (let i = c0 - 1; i <= c1 - 1; i++) {
      if (i === c1 - 1 || e.cond[i + 1] !== e.cond[i]) {
        svg.appendChild(s("rect", { x: x(ini + 1) - wd / 2, y: y3, width: (i - ini + 1) * wd, height: alt3, class: CLASE_CONDICION[e.cond[i]] }));
        ini = i + 1;
      }
    }

    // Meses
    const cadaDos = iw / 12 < 30;
    INICIO_MES.forEach((d, i) => {
      const fin = i < 11 ? INICIO_MES[i + 1] : N + 1;
      svg.appendChild(s("line", { x1: x(d) - wd / 2, x2: x(d) - wd / 2, y1: y3 + alt3, y2: y3 + alt3 + 5, class: "marca-mes" }));
      if (!cadaDos || i % 2 === 0) {
        svg.appendChild(s("text", { x: x((d + fin - 1) / 2), y: y3 + alt3 + 18, class: "texto-eje", "text-anchor": "middle" }, MESES[i]));
      }
    });

    // Leyenda
    const yl = H - 16;
    [["c-sequia", "Sequía"], ["c-favorable", "Favorable"], ["c-exceso", "Exceso"]].forEach((it, i) => {
      const xl = m.l + i * 96;
      svg.appendChild(s("rect", { x: xl, y: yl - 10, width: 12, height: 12, class: it[0] }));
      svg.appendChild(s("text", { x: xl + 17, y: yl, class: "texto-eje" }, it[1]));
    });
  }

  function dibujarEscenarios(datos, contenedor) {
    const W = ancho(contenedor), fila = 56, m = { l: 4, r: 4, t: 6 };
    const n = datos.escenarios.length, H = m.t + n * fila + 34;
    const svg = nuevoSvg(contenedor, W, H);
    const iw = W - m.l - m.r;
    const total = ["NS", "NF", "NE"].reduce((t, k) => t + datos.escenarios[0].resumen[k], 0);
    const tramos = [["NS", "c-sequia", "Sequía"], ["NF", "c-favorable", "Favorable"], ["NE", "c-exceso", "Exceso"]];

    datos.escenarios.forEach((e, i) => {
      const y0 = m.t + i * fila;
      svg.appendChild(s("text", { x: m.l, y: y0 + 14, class: "nombre-escenario" }, e.nombre));
      let x0 = m.l;
      tramos.forEach((t) => {
        const w = (e.resumen[t[0]] / total) * iw;
        const barra = s("rect", { x: x0, y: y0 + 22, width: w, height: 24, class: t[1] });
        barra.appendChild(s("title", null, e.nombre + ", " + t[2].toLowerCase() + ": " + fmt(e.resumen[t[0]], 1) + " días"));
        svg.appendChild(barra);
        if (w > 34) svg.appendChild(s("text", { x: x0 + w / 2, y: y0 + 39, class: "texto-barra", "text-anchor": "middle" }, fmt(e.resumen[t[0]], 0)));
        x0 += w;
      });
    });
    const yl = H - 10;
    tramos.forEach((t, i) => {
      const xl = m.l + i * 96;
      svg.appendChild(s("rect", { x: xl, y: yl - 10, width: 12, height: 12, class: t[1] }));
      svg.appendChild(s("text", { x: xl + 17, y: yl, class: "texto-eje" }, t[2]));
    });
  }

  function dibujarGraficos() {
    if (estado.resultado && !$("resultados").hidden) {
      dibujarHistograma(estado.resultado.histograma, estado.resultado.theta, $("grafico-histograma"));
      dibujarAnio(estado.resultado, $("grafico-anio"));
    }
    if (estado.escenarios && !$("escenarios").hidden) {
      dibujarEscenarios(estado.escenarios, $("grafico-escenarios"));
    }
  }

  // Acciones

  async function simular() {
    const r = await pedirJSON(RUTAS.simular, post(recogerCuerpo()));
    estado.resultado = r;
    pintarAvisos(r.avisos);
    pintarResumen(r);
    $("resultados").hidden = false;
    dibujarGraficos();
    desplazar($("resultados"));
  }

  async function compararEscenarios() {
    const r = await pedirJSON(RUTAS.escenarios, post(recogerCuerpo()));
    estado.escenarios = r;
    pintarAvisos(r.avisos);
    pintarTablaEscenarios(r);
    $("escenarios").hidden = false;
    dibujarGraficos();
    desplazar($("escenarios"));
  }

  async function descargar() {
    const respuesta = await fetch(RUTAS.descargar, post(recogerCuerpo()));
    if (!respuesta.ok) throw errorApi(await leerErrores(respuesta));
    const blob = await respuesta.blob();
    const enlace = el("a", { href: URL.createObjectURL(blob), download: "simulacion_riesgo.csv" });
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
  }

  async function iniciar() {
    habilitar(false);
    try {
      const zonas = await pedirJSON(RUTAS.zonas);
      const lista = $("zona");
      zonas.forEach((z) => lista.appendChild(el("option", { value: z.id }, z.nombre)));
      await cargarZona(lista.value);
      habilitar(true);
    } catch (e) {
      mostrarErrores(e.mensajes || ["No se pudo cargar la configuración. Recargue la página."]);
    }
  }

  $("btn-simular").addEventListener("click", () => ejecutar(simular));
  $("btn-escenarios").addEventListener("click", () => ejecutar(compararEscenarios));
  $("btn-descargar").addEventListener("click", () => ejecutar(descargar));
  $("btn-restablecer").addEventListener("click", () => {
    construirFormulario(estado.definicion);
    marcarDesactualizado();
  });
  $("zona").addEventListener("change", () => ejecutar(() => cargarZona($("zona").value)));
  document.querySelectorAll('input[name="modo"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      $("panel-avanzado").hidden = !$("modo-avanzado").checked;
      marcarDesactualizado();
    });
  });
  $("panel-avanzado").addEventListener("input", marcarDesactualizado);

  let anchoDibujado = 0;
  let temporizador = null;
  window.addEventListener("resize", () => {
    clearTimeout(temporizador);
    temporizador = setTimeout(() => {
      const actual = ancho($("grafico-histograma"));
      if (Math.abs(actual - anchoDibujado) > 8) {
        anchoDibujado = actual;
        dibujarGraficos();
      }
    }, 150);
  });

  iniciar();
}());