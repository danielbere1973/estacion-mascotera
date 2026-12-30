"use client";

import { useEffect, useState } from "react";
import { Combobox } from "@/components/combobox";
import { formatCurrency } from "@/lib/format";
import { mensajeErrorGeo, obtenerPosicion } from "@/lib/geolocalizacion";
import { formatoKm } from "@/lib/km-recorridos";
import type { Lugar } from "@/lib/ruta";
import { calcularDistancia, recalcularRuta, type Ruta, type Ubicacion } from "./actions";

type Vehiculo = { id: number; nombre: string; auto: string | null; costoPorKm: number };
type Cliente = { id: number; nombre: string; telefono: string; direccion: string; direccion2: string | null };
type Direccion = { calle: string; localidad: string };
type Resultado = Ruta & { origenes: Lugar[]; destinos: Lugar[]; iOrigen: number; iDestino: number };

// Valor del selector para un vehículo que no está en Costos/KM (los ids arrancan en 1).
const A_MANO = 0;
const LOCALIDAD_INICIAL = "Ciudad de Buenos Aires, CABA";
const CAMPO = "w-full rounded-md border border-gray-300 px-3 py-2 text-sm";

// Dos o más opciones en botones (ej. Ubicación actual / Dirección específica).
function Opciones<T extends string>({
  etiqueta,
  opciones,
  valor,
  onCambio,
}: {
  etiqueta: string;
  opciones: { valor: T; texto: string }[];
  valor: T;
  onCambio: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={etiqueta} className="flex gap-1 rounded-lg bg-gray-100 p-1">
      {opciones.map((o) => (
        <button
          key={o.valor}
          type="button"
          aria-pressed={valor === o.valor}
          onClick={() => onCambio(o.valor)}
          className={`flex-1 rounded-md px-3 py-2 text-sm font-medium ${
            valor === o.valor ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-800"
          }`}
        >
          {o.texto}
        </button>
      ))}
    </div>
  );
}

function CamposDireccion({
  nombre,
  valor,
  onCambio,
}: {
  nombre: string;
  valor: Direccion;
  onCambio: (d: Direccion) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className="space-y-1 text-sm font-medium text-gray-700">
        Calle y altura
        <input
          value={valor.calle}
          onChange={(e) => onCambio({ ...valor, calle: e.target.value })}
          placeholder="Ej: Av. Rivadavia 4900"
          aria-label={`Calle y altura del ${nombre}`}
          required
          className={`${CAMPO} font-normal`}
        />
      </label>
      <label className="space-y-1 text-sm font-medium text-gray-700">
        Localidad
        <input
          value={valor.localidad}
          onChange={(e) => onCambio({ ...valor, localidad: e.target.value })}
          list="localidades-calculo"
          placeholder="Escribí para buscar..."
          autoComplete="off"
          aria-label={`Localidad del ${nombre}`}
          required
          className={`${CAMPO} font-normal`}
        />
      </label>
    </div>
  );
}

// Lugar que se usó para el cálculo; si la dirección coincidió con varios, deja elegir otro.
function LugarUsado({
  titulo,
  lugares,
  indice,
  onElegir,
  deshabilitado,
}: {
  titulo: string;
  lugares: Lugar[];
  indice: number;
  onElegir: (i: number) => void;
  deshabilitado: boolean;
}) {
  const lugar = lugares[indice];
  return (
    <div className="space-y-1 text-sm">
      <p className="break-words text-gray-700">
        <span className="font-medium">{titulo}:</span> {lugar.etiqueta}{" "}
        <a
          href={`https://www.openstreetmap.org/?mlat=${lugar.latitud}&mlon=${lugar.longitud}#map=17/${lugar.latitud}/${lugar.longitud}`}
          target="_blank"
          rel="noopener noreferrer"
          className="whitespace-nowrap text-blue-600 hover:underline"
        >
          Ver en el mapa
        </a>
      </p>
      {lugares.length > 1 && (
        <label className="block text-xs text-amber-700">
          Hay {lugares.length} lugares con esa dirección. Revisá que sea el correcto:
          <select
            value={indice}
            disabled={deshabilitado}
            onChange={(e) => onElegir(Number(e.target.value))}
            className={`${CAMPO} mt-1 text-gray-900`}
          >
            {lugares.map((l, i) => (
              <option key={i} value={i}>
                {i + 1}. {l.etiqueta}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

export function CalculoPanel({
  vehiculos,
  clientes,
  usuarioId,
}: {
  vehiculos: Vehiculo[];
  clientes: Cliente[];
  usuarioId: number;
}) {
  // Arranca con el auto propio, si está cargado. Sin ninguno cargado queda la opción a mano.
  const [vehiculoId, setVehiculoId] = useState(
    () => (vehiculos.find((v) => v.id === usuarioId) ?? vehiculos[0])?.id ?? A_MANO
  );
  const [nombreAMano, setNombreAMano] = useState("");
  const [costoAMano, setCostoAMano] = useState("");
  const [idaYVuelta, setIdaYVuelta] = useState(false);
  const [tipoOrigen, setTipoOrigen] = useState<"actual" | "direccion">("actual");
  const [origen, setOrigen] = useState<Direccion>({ calle: "", localidad: LOCALIDAD_INICIAL });
  const [tipoDestino, setTipoDestino] = useState<"cliente" | "direccion">("cliente");
  const [destino, setDestino] = useState<Direccion>({ calle: "", localidad: LOCALIDAD_INICIAL });
  const [clienteId, setClienteId] = useState("");
  const [segunda, setSegunda] = useState(false);
  const [localidades, setLocalidades] = useState<string[]>([]);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [calculando, setCalculando] = useState(false);

  useEffect(() => {
    fetch("/localidades-ar.json")
      .then((r) => r.json() as Promise<string[]>)
      .then(setLocalidades)
      .catch(() => {});
  }, []);

  const vehiculo = vehiculos.find((v) => v.id === vehiculoId);
  const costoPorKm = vehiculo ? vehiculo.costoPorKm : Number(costoAMano);
  const cliente = clientes.find((c) => String(c.id) === clienteId);

  // Al cambiar el origen o el destino el resultado anterior ya no corresponde.
  function alCambiar<T>(guardar: (v: T) => void) {
    return (v: T) => {
      guardar(v);
      setResultado(null);
      setError(null);
    };
  }

  async function calcular(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResultado(null);
    if (tipoDestino === "cliente" && !cliente) {
      setError("Elegí un cliente de la lista.");
      return;
    }
    setCalculando(true);
    try {
      let desde: Ubicacion;
      if (tipoOrigen === "actual") {
        if (!navigator.geolocation) {
          setError("Este navegador no permite obtener la ubicación. Usá una dirección específica.");
          return;
        }
        try {
          const { coords } = await obtenerPosicion();
          desde = { tipo: "actual", latitud: coords.latitude, longitud: coords.longitude };
        } catch (err) {
          setError(mensajeErrorGeo(err as GeolocationPositionError));
          return;
        }
      } else {
        desde = { tipo: "direccion", ...origen };
      }
      const hasta: Ubicacion =
        tipoDestino === "cliente"
          ? { tipo: "cliente", clienteId: Number(clienteId), segunda: segunda && Boolean(cliente?.direccion2) }
          : { tipo: "direccion", ...destino };
      const r = await calcularDistancia(desde, hasta);
      if ("error" in r) setError(r.error);
      else setResultado({ ...r, iOrigen: 0, iDestino: 0 });
    } catch {
      setError("No se pudo calcular la distancia. Revisá la conexión y probá de nuevo.");
    } finally {
      setCalculando(false);
    }
  }

  async function elegirLugar(iOrigen: number, iDestino: number) {
    if (!resultado) return;
    setError(null);
    setCalculando(true);
    try {
      const r = await recalcularRuta(resultado.origenes[iOrigen], resultado.destinos[iDestino]);
      if ("error" in r) setError(r.error);
      else setResultado({ ...resultado, ...r, iOrigen, iDestino });
    } catch {
      setError("No se pudo calcular la distancia. Revisá la conexión y probá de nuevo.");
    } finally {
      setCalculando(false);
    }
  }

  const km = resultado ? resultado.ida.km + (idaYVuelta ? resultado.vuelta.km : 0) : 0;
  const minutos = resultado ? resultado.ida.minutos + (idaYVuelta ? resultado.vuelta.minutos : 0) : 0;

  return (
    <>
      <form onSubmit={calcular} className="space-y-5 rounded-xl border border-gray-200 bg-white p-4">
        {/* Bloqueado mientras calcula, para que el resultado corresponda a lo que se ve. */}
        <fieldset disabled={calculando} className="min-w-0 space-y-5">
          <label className="block space-y-1 text-sm font-medium text-gray-700">
            Vehículo
            <select
              value={vehiculoId}
              onChange={(e) => setVehiculoId(Number(e.target.value))}
              className={`${CAMPO} font-normal`}
            >
              {vehiculos.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.auto ?? "Auto sin nombre"} · {v.nombre} · {formatCurrency(v.costoPorKm)}/km
                </option>
              ))}
              <option value={A_MANO}>➕ Otro vehículo (valor a mano)</option>
            </select>
          </label>

          {vehiculoId === A_MANO && (
            <div className="space-y-1">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-sm font-medium text-gray-700">
                  Valor por km ($)
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0.01"
                    step="0.01"
                    value={costoAMano}
                    onChange={(e) => setCostoAMano(e.target.value)}
                    placeholder="Ej: 350"
                    required
                    className={`${CAMPO} font-normal`}
                  />
                </label>
                <label className="space-y-1 text-sm font-medium text-gray-700">
                  Vehículo (opcional)
                  <input
                    value={nombreAMano}
                    onChange={(e) => setNombreAMano(e.target.value)}
                    placeholder="Ej: Renault Kangoo"
                    className={`${CAMPO} font-normal`}
                  />
                </label>
              </div>
              <p className="text-xs text-gray-500">Se usa solo para este cálculo, no se agrega a Costos/KM.</p>
            </div>
          )}

          <div className="space-y-3">
            <p className="text-sm font-medium text-gray-700">Origen</p>
            <Opciones
              etiqueta="Origen"
              opciones={[
                { valor: "actual", texto: "Ubicación actual" },
                { valor: "direccion", texto: "Dirección específica" },
              ]}
              valor={tipoOrigen}
              onCambio={alCambiar(setTipoOrigen)}
            />
            {tipoOrigen === "direccion" && (
              <CamposDireccion nombre="origen" valor={origen} onCambio={alCambiar(setOrigen)} />
            )}
          </div>

          <div className="space-y-3">
            <p className="text-sm font-medium text-gray-700">Destino</p>
            <Opciones
              etiqueta="Destino"
              opciones={[
                { valor: "cliente", texto: "Cliente" },
                { valor: "direccion", texto: "Dirección específica" },
              ]}
              valor={tipoDestino}
              onCambio={alCambiar(setTipoDestino)}
            />
            {tipoDestino === "direccion" ? (
              <CamposDireccion nombre="destino" valor={destino} onCambio={alCambiar(setDestino)} />
            ) : (
              <div className="space-y-2">
                <Combobox
                  options={clientes.map((c) => ({
                    value: String(c.id),
                    label: c.nombre,
                    search: `${c.telefono} ${c.direccion}`,
                  }))}
                  value={clienteId}
                  onSelect={(v) => {
                    alCambiar(setClienteId)(v);
                    setSegunda(false);
                  }}
                  placeholder="Buscar cliente..."
                  required
                />
                {cliente?.direccion2 ? (
                  <select
                    value={segunda ? "2" : "1"}
                    onChange={(e) => alCambiar(setSegunda)(e.target.value === "2")}
                    aria-label="Dirección del cliente"
                    className={CAMPO}
                  >
                    <option value="1">{cliente.direccion}</option>
                    <option value="2">{cliente.direccion2}</option>
                  </select>
                ) : (
                  cliente && (
                    <p className="break-words text-xs text-gray-500">📍 {cliente.direccion || "Sin dirección cargada"}</p>
                  )
                )}
              </div>
            )}
          </div>

          <div className="space-y-3">
            <p className="text-sm font-medium text-gray-700">Recorrido</p>
            <Opciones
              etiqueta="Recorrido"
              opciones={[
                { valor: "ida", texto: "Solo ida" },
                { valor: "vuelta", texto: "Ida y vuelta" },
              ]}
              valor={idaYVuelta ? "vuelta" : "ida"}
              onCambio={(v) => setIdaYVuelta(v === "vuelta")}
            />
          </div>

          <button
            type="submit"
            className="w-full rounded-md bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 sm:w-auto"
          >
            {calculando ? "Calculando..." : "Calcular distancia"}
          </button>
        </fieldset>
        <datalist id="localidades-calculo">
          {localidades.map((l) => (
            <option key={l} value={l} />
          ))}
        </datalist>
      </form>

      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {resultado && (
        <section aria-label="Resultado" className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-2xl font-bold text-gray-900">{formatoKm(km)}</p>
              <p className="text-xs text-gray-500">
                {idaYVuelta ? "ida y vuelta" : "solo ida"} · unos {minutos} min sin tránsito
              </p>
              {idaYVuelta && (
                <p className="text-xs text-gray-500">
                  ida {formatoKm(resultado.ida.km)} + vuelta {formatoKm(resultado.vuelta.km)}
                </p>
              )}
            </div>
            <div>
              {costoPorKm > 0 ? (
                <>
                  <p className="text-2xl font-bold text-gray-900">{formatCurrency(km * costoPorKm)}</p>
                  <p className="break-words text-xs text-gray-500">
                    costo a {formatCurrency(costoPorKm)}/km
                    {!vehiculo && nombreAMano.trim() && ` · ${nombreAMano.trim()}`}
                  </p>
                </>
              ) : (
                <p className="text-sm text-amber-700">
                  {vehiculo ? "Este vehículo no tiene costo por km cargado en Costos/KM." : "Ingresá el valor por km para ver el costo."}
                </p>
              )}
            </div>
          </div>
          <div className="space-y-3 border-t border-gray-100 pt-3">
            <LugarUsado
              titulo="Origen"
              lugares={resultado.origenes}
              indice={resultado.iOrigen}
              onElegir={(i) => elegirLugar(i, resultado.iDestino)}
              deshabilitado={calculando}
            />
            <LugarUsado
              titulo="Destino"
              lugares={resultado.destinos}
              indice={resultado.iDestino}
              onElegir={(i) => elegirLugar(resultado.iOrigen, i)}
              deshabilitado={calculando}
            />
          </div>
          <p className="text-xs text-gray-400">
            Estimación por calle, no se guarda. Datos de Georef Argentina, USIG (GCBA) y{" "}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">
              © OpenStreetMap
            </a>
            .
          </p>
        </section>
      )}
    </>
  );
}
