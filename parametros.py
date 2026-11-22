import numpy as np

EPOCAS = ["Seca", "Transición", "Lluviosa"]

# Tabla 5 y ecuación (26): el año inicia el 1 de septiembre y la campaña es del 1 de octubre al 30 de abril
DIAS_ANIO = 365
CAMPANIA = (31, 242)

# Tabla 6: parámetros generales
GENERALES = {
    "C":      dict(nombre="Capacidad de retención de agua del suelo", unidad="mm",       valor=50.0,  min=1.0,  max=500.0,  entero=False),
    "p":      dict(nombre="Fracción de agotamiento sin estrés",      unidad="",         valor=0.5,   min=0.01, max=0.99,   entero=False),
    "S0":     dict(nombre="Agua inicial del suelo",                  unidad="mm",       valor=15.0,  min=0.0,  max=500.0,  entero=False),
    "a":      dict(nombre="Coeficiente base de demanda",             unidad="mm/día/kPa", valor=3.0, min=0.01, max=20.0,   entero=False),
    "b":      dict(nombre="Coeficiente de efecto del viento",        unidad="mm/día/kPa por km/h", valor=0.4, min=0.0, max=5.0, entero=False),
    "K":      dict(nombre="Número de réplicas (años simulados)",     unidad="años",     valor=1000,  min=1,    max=5000,   entero=True),
    "theta":  dict(nombre="Umbral de año crítico",                   unidad="",         valor=0.70,  min=0.01, max=0.99,   entero=False),
    "semilla": dict(nombre="Semilla del generador",                  unidad="",         valor=2026,  min=1,    max=2**32 - 1, entero=True),
}

# Tabla 7: parámetros por época, en el orden [seca, transición, lluviosa]
EPOCA = {
    "p0":  dict(simbolo="p0",  nombre="Probabilidad de día seco",   unidad="",     valores=[0.95, 0.70, 0.45], min=0.01, max=0.99),
    "aP":  dict(simbolo="αP",  nombre="Forma gamma",                unidad="",     valores=[2.0, 2.0, 2.0],    min=0.1,  max=20.0),
    "bP":  dict(simbolo="βP",  nombre="Escala gamma",               unidad="mm",   valores=[2.0, 2.5, 3.0],    min=0.1,  max=50.0),
    "muT": dict(simbolo="μT",  nombre="Temperatura media",          unidad="°C",   valores=[5.5, 8.0, 9.0],    min=-20.0, max=40.0),
    "sgT": dict(simbolo="σT",  nombre="Desviación estándar de T",   unidad="°C",   valores=[2.5, 2.0, 1.8],    min=0.1,  max=10.0),
    "aH1": dict(simbolo="αH1", nombre="Humedad: parámetro beta 1",  unidad="",     valores=[5.0, 8.0, 14.0],   min=0.5,  max=50.0),
    "aH2": dict(simbolo="αH2", nombre="Humedad: parámetro beta 2",  unidad="",     valores=[6.0, 6.0, 6.0],    min=0.5,  max=50.0),
    "aV":  dict(simbolo="αV",  nombre="Forma Weibull del viento",   unidad="",     valores=[2.0, 2.0, 2.0],    min=0.5,  max=10.0),
    "bV":  dict(simbolo="βV",  nombre="Escala Weibull del viento",  unidad="km/h", valores=[16.0, 14.0, 12.0], min=1.0,  max=60.0),
}


def parametros_por_defecto():
    return {
        "generales": {k: d["valor"] for k, d in GENERALES.items()},
        "epoca": {k: list(d["valores"]) for k, d in EPOCA.items()},
    }


def _convertir(valor, entero):
    x = float(valor)
    if not np.isfinite(x):
        raise ValueError
    if entero:
        if x != int(x):
            raise ValueError
        return int(x)
    return x


def validar_parametros(datos=None):
    """Recibe un diccionario (por ejemplo el JSON del formulario) y devuelve (parametros, errores).
    Los valores que no se envían toman el valor por defecto. Si hay errores, parametros es None."""
    datos = datos or {}
    base = parametros_por_defecto()
    errores = []

    generales = {}
    for k, d in GENERALES.items():
        crudo = datos.get("generales", {}).get(k, base["generales"][k])
        try:
            v = _convertir(crudo, d["entero"])
        except (TypeError, ValueError):
            errores.append(f"{d['nombre']} ({k}): debe ser un número" + (" entero." if d["entero"] else "."))
            continue
        if not d["min"] <= v <= d["max"]:
            errores.append(f"{d['nombre']} ({k}): debe estar entre {d['min']} y {d['max']}.")
            continue
        generales[k] = v

    if "C" in generales and "S0" in generales and generales["S0"] > generales["C"]:
        errores.append("Agua inicial del suelo (S0): no puede superar la capacidad C.")

    epoca = {}
    for k, d in EPOCA.items():
        crudo = datos.get("epoca", {}).get(k, base["epoca"][k])
        if not isinstance(crudo, (list, tuple)) or len(crudo) != 3:
            errores.append(f"{d['nombre']} ({d['simbolo']}): se necesitan 3 valores (seca, transición, lluviosa).")
            continue
        try:
            vals = [_convertir(x, False) for x in crudo]
        except (TypeError, ValueError):
            errores.append(f"{d['nombre']} ({d['simbolo']}): todos los valores deben ser números.")
            continue
        for nombre_epoca, v in zip(EPOCAS, vals):
            if not d["min"] <= v <= d["max"]:
                errores.append(f"{d['nombre']} ({d['simbolo']}), época {nombre_epoca}: debe estar entre {d['min']} y {d['max']}.")
        epoca[k] = np.array(vals)

    if errores:
        return None, errores

    generales["S_umbral"] = (1 - generales["p"]) * generales["C"]   # ecuación (25)
    return {"generales": generales, "epoca": epoca}, []
