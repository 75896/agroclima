import csv
import io
import json
from pathlib import Path

import numpy as np
from flask import Flask, Response, jsonify, render_template, request
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from werkzeug.middleware.proxy_fix import ProxyFix

import modelo
from parametros import CAMPANIA, EPOCA, EPOCAS, GENERALES, validar_parametros

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 64 * 1024

# Detrás del proxy del servicio de alojamiento, toma la dirección real del visitante
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

# Límite de peticiones por visitante para evitar abusos; si varios usan la misma red (por ejemplo un aula),
# comparten el límite, por eso los valores son generosos
limitador = Limiter(get_remote_address, app=app, storage_uri="memory://")
LIMITE_SIMULAR = "60 per minute; 600 per hour"
LIMITE_ESCENARIOS = "20 per minute; 200 per hour"
LIMITE_DESCARGAR = "30 per minute; 300 per hour"

ZONA_POR_DEFECTO = "altiplano_referencia"

AVISO_LIMITES = ("El modelo evalúa solo sequía y exceso de humedad. No representa heladas ni granizo, "
                 "no estima el rendimiento de los cultivos y no es un pronóstico de la campaña.")
AVISO_REFERENCIA = ("Estos resultados usan valores supuestos de referencia, no calibrados con datos del SENAMHI, "
                    "y no corresponden a una zona real.")


def cargar_zonas():
    zonas = {}
    for ruta in sorted((Path(__file__).parent / "zonas").glob("*.json")):
        datos = json.loads(ruta.read_text(encoding="utf-8"))
        _, errores = validar_parametros(datos)
        if errores:
            raise ValueError(f"La zona {ruta.name} tiene parámetros inválidos: {errores}")
        zonas[datos["id"]] = datos
    return zonas


ZONAS = cargar_zonas()


def avisos(zona):
    lista = [AVISO_LIMITES]
    if not zona.get("calibrada", False):
        lista.insert(0, AVISO_REFERENCIA)
    return lista


def resumen_zona(zona):
    return {"id": zona["id"], "nombre": zona["nombre"], "calibrada": zona.get("calibrada", False),
            "fuente": zona.get("fuente", "")}


def error_json(mensajes, codigo=400):
    return jsonify(errores=mensajes if isinstance(mensajes, list) else [mensajes]), codigo


def leer_parametros():
    """Lee el JSON de la petición, parte de los valores de la zona elegida y valida el resultado.
    Devuelve (zona, parametros, None) o (None, None, respuesta_de_error)."""
    datos = request.get_json(silent=True)
    if not isinstance(datos, dict):
        return None, None, error_json("La petición debe ser un JSON.")
    zona = ZONAS.get(datos.get("zona", ZONA_POR_DEFECTO))
    if zona is None:
        return None, None, error_json("La zona indicada no existe.", 404)
    for clave in ("generales", "epoca"):
        if not isinstance(datos.get(clave, {}), dict):
            return None, None, error_json(f"'{clave}' debe ser un objeto.")

    generales = dict(zona["generales"])
    generales.update(datos.get("generales", {}))
    epoca = {k: list(v) for k, v in zona["epoca"].items()}
    epoca.update(datos.get("epoca", {}))
    par, errores = validar_parametros({"generales": generales, "epoca": epoca})
    if errores:
        return None, None, error_json(errores)
    return zona, par, None


def histograma(ir):
    conteos, bordes = np.histogram(ir, bins=20, range=(0, 1))
    return {"bordes": bordes.round(2).tolist(), "conteos": conteos.tolist()}


def redondear(resumen):
    return {k: round(v, 4) for k, v in resumen.items()}


@app.get("/")
def inicio():
    return render_template("index.html", zonas=[resumen_zona(z) for z in ZONAS.values()])


@app.get("/simulador")
def simulador():
    return render_template("simulador.html")


@app.get("/metodologia")
def metodologia():
    return render_template("metodologia.html", generales=GENERALES, epoca=EPOCA, epocas=EPOCAS,
                           dias_campania=CAMPANIA[1] - CAMPANIA[0] + 1)


@app.get("/api/zonas")
def api_zonas():
    return jsonify([resumen_zona(z) for z in ZONAS.values()])


@app.get("/api/parametros")
def api_parametros():
    """Parámetros de una zona con sus nombres, unidades y rangos, para armar el formulario."""
    zona = ZONAS.get(request.args.get("zona", ZONA_POR_DEFECTO))
    if zona is None:
        return error_json("La zona indicada no existe.", 404)
    generales = [dict(clave=k, nombre=d["nombre"], unidad=d["unidad"], valor=zona["generales"].get(k, d["valor"]),
                      min=d["min"], max=d["max"], entero=d["entero"]) for k, d in GENERALES.items()]
    epoca = [dict(clave=k, simbolo=d["simbolo"], nombre=d["nombre"], unidad=d["unidad"],
                  valores=zona["epoca"].get(k, d["valores"]), min=d["min"], max=d["max"]) for k, d in EPOCA.items()]
    return jsonify(zona=resumen_zona(zona), generales=generales, epoca=epoca, epocas=EPOCAS, avisos=avisos(zona))


@app.post("/api/simular")
@limitador.limit(LIMITE_SIMULAR)
def api_simular():
    zona, par, error = leer_parametros()
    if error:
        return error
    g = par["generales"]
    res = modelo.simular(par)
    e = res["ejemplo"]
    return jsonify(
        zona=resumen_zona(zona),
        K=res["K"],
        semilla_usada=g["semilla"],
        theta=g["theta"],
        C=g["C"],
        S_umbral=g["S_umbral"],
        campania=list(CAMPANIA),
        resumen=redondear(modelo.resumen(res, g["theta"])),
        histograma=histograma(res["IR"]),
        ejemplo={"P": np.round(e["P"], 2).tolist(), "S": np.round(e["S"], 2).tolist(), "cond": e["cond"].tolist()},
        avisos=avisos(zona),
    )


@app.post("/api/escenarios")
@limitador.limit(LIMITE_ESCENARIOS)
def api_escenarios():
    zona, par, error = leer_parametros()
    if error:
        return error
    g = par["generales"]
    escenarios = modelo.simular_escenarios(par)
    return jsonify(
        zona=resumen_zona(zona),
        K=g["K"],
        semilla_usada=g["semilla"],
        theta=g["theta"],
        escenarios=[{"nombre": nombre, "delta_p0": d["delta_p0"], "resumen": redondear(d["resumen"]),
                     "histograma": histograma(d["res"]["IR"])} for nombre, d in escenarios.items()],
        avisos=avisos(zona),
    )


@app.post("/api/descargar")
@limitador.limit(LIMITE_DESCARGAR)
def api_descargar():
    """Resultados por año en CSV (separador ; y coma decimal, para abrirlo directamente en Excel en español)."""
    zona, par, error = leer_parametros()
    if error:
        return error
    g = par["generales"]
    res = modelo.simular(par)
    r = modelo.resumen(res, g["theta"])
    num = lambda x: f"{x:.4f}".replace(".", ",")

    salida = io.StringIO()
    for aviso in avisos(zona):
        salida.write(f"# {aviso}\n")
    salida.write(f"# Zona: {zona['nombre']} | años simulados: {res['K']} | semilla: {g['semilla']}\n")
    salida.write(f"# IR promedio: {num(r['IR_prom'])} | Probabilidad de año crítico (IR > {num(g['theta'])}): {num(r['Pc'])}\n")
    escritor = csv.writer(salida, delimiter=";", lineterminator="\n")
    escritor.writerow(["anio", "dias_sequia", "dias_favorables", "dias_exceso", "indice_riesgo"])
    for i in range(res["K"]):
        escritor.writerow([i + 1, int(res["NS"][i]), int(res["NF"][i]), int(res["NE"][i]), num(float(res["IR"][i]))])
    return Response("\ufeff" + salida.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": "attachment; filename=simulacion_riesgo.csv"})


@app.errorhandler(413)
def demasiado_grande(_):
    return error_json("La petición es demasiado grande.", 413)


@app.errorhandler(429)
def demasiadas_peticiones(_):
    return error_json("Se hicieron demasiadas simulaciones seguidas. Espere un momento e intente de nuevo.", 429)


if __name__ == "__main__":
    app.run(debug=True)
