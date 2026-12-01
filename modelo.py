Simulacion
 · PY
import numpy as np
from scipy import stats
 
from parametros import DIAS_ANIO, CAMPANIA
 
M = 2**32
MASCARA = np.uint64(M - 1)
 
# Condición de cada día de la campaña
FAVORABLE, SEQUIA, EXCESO = 0, 1, 2
NOMBRES_CONDICION = {FAVORABLE: "Favorable", SEQUIA: "Sequía", EXCESO: "Exceso"}
 
 
class LCG:
    """Generador congruencial lineal mixto, ecuaciones (6) y (7). Los valores de a, c y m cumplen Hull y Dobell."""
    A, C = 1664525, 1013904223
 
    def __init__(self, semilla=12345):
        self.x = int(semilla) % M
 
    def uniformes(self, n):
        # Cada paso es x -> (A·x + C) mod M. Para no recorrer los n pasos uno por uno, se duplica el bloque:
        # los valores L+1 a 2L resultan de aplicar a los L primeros la composición de L pasos.
        # La secuencia es exactamente la misma que la del bucle simple.
        xs = np.array([(self.A * self.x + self.C) % M], dtype=np.uint64)
        a_L, c_L = self.A, self.C
        while len(xs) < n:
            siguiente = (xs * np.uint64(a_L) + np.uint64(c_L)) & MASCARA
            xs = np.concatenate([xs, siguiente])
            a_L, c_L = (a_L * a_L) % M, (a_L * c_L + c_L) % M
        xs = xs[:n]
        self.x = int(xs[-1])
        return np.clip(xs / M, 1e-12, 1 - 1e-12)
 
 
def epoca(t):
    """Ecuación (20): 1 = seca, 2 = transición, 3 = lluviosa."""
    t = np.asarray(t)
    e = np.ones_like(t)
    e[((t >= 31) & (t <= 91)) | ((t >= 213) & (t <= 242))] = 2
    e[(t >= 92) & (t <= 212)] = 3
    return e
 
 
T_DIAS = np.arange(1, DIAS_ANIO + 1)
E_IDX = epoca(T_DIAS) - 1
MASK_OMEGA = (T_DIAS >= CAMPANIA[0]) & (T_DIAS <= CAMPANIA[1])
 
 
def _simular_bloque(gen, par, n_anios):
    """Simula n_anios años a la vez; cada año consume su propio bloque de números del generador."""
    g, e = par["generales"], par["epoca"]
    forma = (n_anios, DIAS_ANIO)
 
    # ------------------------------------------------------------------
    # Números uniformes U(0,1) del LCG: 15 por día.
    #   R1  -> precipitación (1 uniforme)
    #   R2  -> temperatura (12 uniformes, columnas 1 a 12)
    #   R3  -> humedad relativa (1 uniforme)
    #   R4  -> viento (1 uniforme)
    # ------------------------------------------------------------------
    U = gen.uniformes(n_anios * DIAS_ANIO * 15).reshape(n_anios, DIAS_ANIO, 15)
    R1, R2, R3, R4 = U[..., 0], U[..., 1:13], U[..., 13], U[..., 14]
    d = lambda k: np.broadcast_to(e[k][E_IDX], forma)
 
    # ==================================================================
    # VARIABLES ALEATORIAS DEL MODELO (ecuaciones 21 a 24)
    # ==================================================================
 
    # (21) PRECIPITACIÓN P: distribución gamma mixta, por transformada inversa.
    #   Parámetros: p0 (prob. de día seco), aP (forma gamma), bP (escala gamma).
    #   Si R1 < p0 el día es seco (P = 0). Si R1 >= p0, se reescala R1 a [0, 1)
    #   con (R1 - p0)/(1 - p0) y se invierte la gamma (ppf) para obtener P en mm.
    p0, aP, bP = d("p0"), d("aP"), d("bP")
    P = np.zeros(forma)
    h = R1 >= p0
    P[h] = stats.gamma.ppf((R1[h] - p0[h]) / (1 - p0[h]), aP[h], scale=bP[h])
 
    # (22) TEMPERATURA T: distribución normal, por convolución de 12 uniformes.
    #   Parámetros: muT (media), sgT (desviación estándar).
    #   La suma de 12 U(0,1) tiene media 6 y varianza 1, así que (suma - 6) es
    #   aproximadamente N(0,1); luego se escala con sgT y se desplaza con muT (°C).
    T = d("muT") + (R2.sum(axis=2) - 6) * d("sgT")
 
    # (23) HUMEDAD RELATIVA H: distribución beta escalada a 0-100, por transformada inversa.
    #   Parámetros: aH1 y aH2 (parámetros de forma de la beta).
    #   La beta (ppf) da un valor en [0, 1] que se multiplica por 100 para obtener %.
    H = 100 * stats.beta.ppf(R3, d("aH1"), d("aH2"))
 
    # (24) VIENTO V: distribución Weibull, por transformada inversa.
    #   Parámetros: aV (forma), bV (escala, km/h).
    #   Inversa de la Weibull: V = bV · (-ln(1 - R4))^(1/aV).
    V = d("bV") * (-np.log(1 - R4)) ** (1 / d("aV"))
 
    # ==================================================================
    # FIN DE LAS VARIABLES ALEATORIAS
    # ==================================================================
 
    # (27) y (28) Demanda evaporativa
    es = 0.6108 * np.exp(17.27 * T / (T + 237.3))
    D = (g["a"] + g["b"] * V) * es * (1 - H / 100)
 
    # (29), (31) Balance de agua, día por día y para todos los años a la vez
    S, Dr = np.empty(forma), np.empty(forma)
    previo = np.full(n_anios, g["S0"])
    for t in range(DIAS_ANIO):
        bal = previo + P[:, t] - D[:, t]
        Dr[:, t] = np.maximum(0.0, bal - g["C"])
        S[:, t] = np.minimum(g["C"], np.maximum(0.0, bal))
        previo = S[:, t]
 
    # (30) Condición del día
    cond = np.full(forma, FAVORABLE, dtype=np.int8)
    cond[S < g["S_umbral"]] = SEQUIA
    cond[Dr > 0] = EXCESO
 
    # (32) y (33) Salidas de cada año, sobre los días de la campaña
    campania = cond[:, MASK_OMEGA]
    NS = (campania == SEQUIA).sum(axis=1)
    NE = (campania == EXCESO).sum(axis=1)
    NF = (campania == FAVORABLE).sum(axis=1)
    IR = (NS + NE) / MASK_OMEGA.sum()
    ejemplo = dict(P=P[0], T=T[0], D=D[0], S=S[0], cond=cond[0])
    return dict(NS=NS, NE=NE, NF=NF, IR=IR, ejemplo=ejemplo)
 
 
def simular(par, K=None, semilla=None, bloque=250):
    """Repite la simulación K veces (R12). Los años se calculan por bloques para no usar demasiada memoria."""
    g = par["generales"]
    K = g["K"] if K is None else K
    gen = LCG(g["semilla"] if semilla is None else semilla)
    partes, ejemplo = [], None
    restante = K
    while restante > 0:
        r = _simular_bloque(gen, par, min(bloque, restante))
        if ejemplo is None:
            ejemplo = r["ejemplo"]
        partes.append(r)
        restante -= bloque
    res = {k: np.concatenate([p[k] for p in partes]) for k in ("NS", "NE", "NF", "IR")}
    res["ejemplo"] = ejemplo
    res["K"] = K
    return res
 
 
def resumen(res, theta):
    """Ecuaciones (34) y (35) y promedios de días por condición."""
    return dict(IR_prom=float(res["IR"].mean()), Pc=float((res["IR"] > theta).mean()),
                NS=float(res["NS"].mean()), NE=float(res["NE"].mean()), NF=float(res["NF"].mean()))
 
 
# Cambio en la probabilidad de día seco de las épocas de transición y lluviosa
ESCENARIOS = {"Año lluvioso": -0.10, "Base": 0.0, "Año seco": 0.10}
 
 
def con_delta_p0(par, delta):
    nuevo = {"generales": dict(par["generales"]), "epoca": {k: v.copy() for k, v in par["epoca"].items()}}
    nuevo["epoca"]["p0"][1:] = np.clip(nuevo["epoca"]["p0"][1:] + delta, 0.01, 0.99)
    return nuevo
 
 
def simular_escenarios(par, deltas=ESCENARIOS):
    salida = {}
    for nombre, delta in deltas.items():
        res = simular(con_delta_p0(par, delta))
        salida[nombre] = dict(delta_p0=delta, res=res, resumen=resumen(res, par["generales"]["theta"]))
    return salida
